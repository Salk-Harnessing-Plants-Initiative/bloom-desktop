import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { load } from 'js-yaml';

const WORKFLOW_PATH = path.join(
  __dirname,
  '..',
  '..',
  '.github',
  'workflows',
  'pr-checks.yml'
);

interface WorkflowJob {
  if?: string;
  needs?: string | string[];
  'runs-on'?: string;
  'timeout-minutes'?: number;
  strategy?: {
    matrix?: Record<string, unknown>;
  };
  steps?: Array<{
    name?: string;
    run?: string;
    with?: Record<string, unknown>;
    [key: string]: unknown;
  }>;
}

interface WorkflowFile {
  on: {
    pull_request?: { types?: string[] };
    merge_group?: { types?: string[] };
    push?: { branches?: string[] };
  };
  concurrency: {
    group: string;
    'cancel-in-progress': string;
  };
  jobs: Record<string, WorkflowJob | undefined>;
}

// test-make (macOS) moved to macos-checks.yml, which runs on demand.
const EXPECTED_TIMEOUTS: Record<string, number> = {
  'build-python': 10,
  'test-integration': 15,
  'test-e2e-dev': 90,
  'test-make-windows': 30,
  'test-make-linux': 20,
};

const MACOS_WORKFLOW_PATH = path.join(
  __dirname,
  '..',
  '..',
  '.github',
  'workflows',
  'macos-checks.yml'
);

function loadWorkflow(): WorkflowFile {
  return load(fs.readFileSync(WORKFLOW_PATH, 'utf8')) as WorkflowFile;
}

it('parses as valid YAML', () => {
  expect(() => loadWorkflow()).not.toThrow();
});

describe('pr-checks.yml concurrency configuration', () => {
  it('declares a top-level concurrency block grouped by workflow and ref', () => {
    const workflow = loadWorkflow();

    expect(workflow.concurrency).toBeDefined();
    expect(workflow.concurrency.group).toBe(
      '${{ github.workflow }}-${{ github.ref }}'
    );
  });

  it('cancels in-progress runs only for pull_request events, not push events', () => {
    const workflow = loadWorkflow();

    expect(workflow.concurrency['cancel-in-progress']).toBe(
      "${{ github.event_name == 'pull_request' }}"
    );
  });
});

describe('pr-checks.yml timeout-minutes on jobs exposed to main-push queuing', () => {
  it.each(Object.entries(EXPECTED_TIMEOUTS))(
    'sets timeout-minutes on %s to %i',
    (jobName, expectedMinutes) => {
      const workflow = loadWorkflow();

      expect(workflow.jobs[jobName]).toBeDefined();
      expect(workflow.jobs[jobName]?.['timeout-minutes']).toBe(expectedMinutes);
    }
  );

  it('does not set timeout-minutes on any job outside the exposed set', () => {
    const workflow = loadWorkflow();
    const unexpectedlyBounded = Object.entries(workflow.jobs)
      .filter(([name]) => !(name in EXPECTED_TIMEOUTS))
      .filter(([, job]) => job?.['timeout-minutes'] !== undefined)
      .map(([name]) => name);

    expect(unexpectedlyBounded).toEqual([]);
  });
});

describe('pr-checks.yml test-make-linux job', () => {
  it('needs build-python and runs on ubuntu-latest', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-make-linux'];

    expect(job).toBeDefined();
    expect(job?.needs).toContain('build-python');
    expect(job?.['runs-on']).toBe('ubuntu-latest');
  });

  it('runs the Linux-scoped make:linux script, not the shared make script', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-make-linux'];
    const makeStep = (job?.steps ?? []).find((step) =>
      step.run?.includes('make:linux')
    );

    expect(makeStep).toBeDefined();
    expect(makeStep?.run).toContain('npm run make:linux');
  });

  it('runs the launch-verification step under xvfb-run with the sandbox disabled', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-make-linux'];
    const launchStep = (job?.steps ?? []).find((step) =>
      step.run?.includes('test:package:launch')
    );

    expect(launchStep).toBeDefined();
    expect(launchStep?.run).toContain('xvfb-run');
    expect(
      (launchStep?.env as Record<string, unknown> | undefined)?.[
        'ELECTRON_DISABLE_SANDBOX'
      ]
    ).toBe(1);
  });

  it('installs dpkg and fakeroot before the deb maker runs, not just fakeroot', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-make-linux'];
    const installStep = (job?.steps ?? []).find((step) =>
      step.run?.includes('apt-get install')
    );

    expect(installStep).toBeDefined();
    // @electron-forge/maker-deb's requiredExternalBinaries lists both —
    // fakeroot was already installed explicitly; dpkg must be too, for the
    // same "don't assume the runner image has it" reasoning.
    expect(installStep?.run).toContain('dpkg');
    expect(installStep?.run).toContain('fakeroot');
  });

  it('verifies maker artifacts were produced before launching the app', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-make-linux'];
    const artifactsStep = (job?.steps ?? []).find((step) =>
      step.run?.includes('test:make:artifacts')
    );

    expect(artifactsStep).toBeDefined();
    expect(artifactsStep?.run).toContain('npm run test:make:artifacts');
  });
});

describe('pr-checks.yml lint-node', () => {
  it('validates deploy/stations.yaml', () => {
    const steps = loadWorkflow().jobs['lint-node']?.steps ?? [];
    expect(steps.map((s) => s.run)).toContain('npm run stations:validate');
  });
});

describe('pr-checks.yml all-checks-passed', () => {
  it('requires test-make-linux to pass', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['all-checks-passed'];

    expect(job).toBeDefined();
    expect(job?.needs).toContain('test-make-linux');
  });

  it('always runs, so a failed dependency fails it instead of skipping it', () => {
    const job = loadWorkflow().jobs['all-checks-passed'];

    expect(job?.if).toBe('always()');
  });

  it('passes the needs context to the verification step', () => {
    const step = verificationStep();

    expect(step.env).toEqual({ NEEDS_JSON: '${{ toJSON(needs) }}' });
  });

  it('succeeds when every needed job succeeded', () => {
    const result = runVerification({
      'lint-node': { result: 'success' },
      'test-unit': { result: 'success' },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('All PR checks passed successfully!');
  });

  it.each(['failure', 'cancelled', 'skipped'])(
    'fails and names the job when a needed job is %s',
    (outcome) => {
      const result = runVerification({
        'lint-node': { result: 'success' },
        'test-e2e-dev': { result: outcome },
      });

      expect(result.status).toBe(1);
      expect(result.stdout).toContain(`test-e2e-dev: ${outcome}`);
      expect(result.stdout).not.toContain('lint-node');
    }
  );
});

describe('pr-checks.yml triggers', () => {
  it('runs on merge_group checks_requested for the development merge queue', () => {
    expect(loadWorkflow().on.merge_group?.types).toEqual(['checks_requested']);
  });

  it('runs on pushes to main and development', () => {
    expect(loadWorkflow().on.push?.branches).toEqual(['main', 'development']);
  });

  it('still runs on pull_request opened, synchronize and reopened', () => {
    expect(loadWorkflow().on.pull_request?.types).toEqual([
      'opened',
      'synchronize',
      'reopened',
    ]);
  });

  it('does not cancel in-progress merge_group runs', () => {
    // cancel-in-progress is true only for pull_request, so merge-queue groups
    // are never cancelled by the concurrency block.
    expect(loadWorkflow().concurrency['cancel-in-progress']).not.toContain(
      'merge_group'
    );
  });
});

function verificationStep(): {
  run: string;
  env?: Record<string, string>;
} {
  const steps = loadWorkflow().jobs['all-checks-passed']?.steps ?? [];
  const step = steps.find((s) => s.name === 'Verify all needed jobs succeeded');
  if (!step?.run) {
    throw new Error('verification step not found in all-checks-passed');
  }
  return step as { run: string; env?: Record<string, string> };
}

/** Runs the verification step's shell script against a fake needs context. */
function runVerification(needs: Record<string, { result: string }>): {
  status: number | null;
  stdout: string;
} {
  const result = spawnSync('bash', ['-e', '-c', verificationStep().run], {
    env: { ...process.env, NEEDS_JSON: JSON.stringify(needs) },
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout };
}

describe('pr-checks.yml test-e2e-dev sharding', () => {
  it('declares a 4-way shard matrix dimension', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-e2e-dev'];

    expect(job?.strategy?.matrix?.shard).toEqual([1, 2, 3, 4]);
  });

  it('passes --shard=${{ matrix.shard }}/4 to every Playwright invocation step', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-e2e-dev'];
    const playwrightSteps = (job?.steps ?? []).filter((step) =>
      step.run?.includes('test:e2e')
    );

    expect(playwrightSteps.length).toBeGreaterThan(0);
    for (const step of playwrightSteps) {
      expect(step.run).toContain('--shard=${{ matrix.shard }}/4');
    }
  });

  it('includes the shard index in the failure-artifact upload name, alongside the OS', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs['test-e2e-dev'];
    const uploadStep = (job?.steps ?? []).find(
      (step) => step.name === 'Upload Playwright test results'
    );

    expect(uploadStep).toBeDefined();
    const artifactName = uploadStep?.with?.name;
    expect(artifactName).toContain('${{ matrix.os }}');
    expect(artifactName).toContain('${{ matrix.shard }}');
  });
});

describe('pr-checks.yml Playwright browsers', () => {
  // The E2E and packaged-app tests drive the Electron app (which has its own
  // Chromium) through Playwright's _electron API, so Playwright's browsers are never
  // used; downloading them took about 2.5 minutes per job on Windows.
  it('does not install Playwright browsers in any job', () => {
    const workflow = loadWorkflow();
    for (const [name, job] of Object.entries(workflow.jobs)) {
      for (const step of job.steps ?? []) {
        expect(step.run ?? '', `job ${name}`).not.toMatch(/playwright install/);
      }
    }
  });
});

/** Every OS a job runs on: its matrix `os` list, or its `runs-on`. */
function jobOses(job: WorkflowJob | undefined): string[] {
  const matrixOs = job?.strategy?.matrix?.os;
  if (Array.isArray(matrixOs)) return matrixOs.map(String);
  return job?.['runs-on'] ? [job['runs-on']] : [];
}

describe('pr-checks.yml without macOS', () => {
  // No scanning station runs macOS, and the organization's few macOS runners
  // held up every PR; macos-checks.yml runs the macOS jobs on demand.
  it('runs no job on macOS', () => {
    const workflow = loadWorkflow();
    const onMac = Object.entries(workflow.jobs)
      .filter(([, job]) => jobOses(job).some((os) => /macos/i.test(os)))
      .map(([name]) => name);

    expect(onMac).toEqual([]);
  });

  it('lists in all-checks-passed only jobs that exist', () => {
    const workflow = loadWorkflow();
    const needs = workflow.jobs['all-checks-passed']?.needs ?? [];
    const missing = (Array.isArray(needs) ? needs : [needs]).filter(
      (name) => !(name in workflow.jobs)
    );

    expect(missing).toEqual([]);
  });
});

describe('macos-checks.yml', () => {
  const macWorkflow = () =>
    load(fs.readFileSync(MACOS_WORKFLOW_PATH, 'utf8')) as {
      on: Record<string, unknown>;
      jobs: Record<string, WorkflowJob>;
    };

  it('runs only when started by hand', () => {
    expect(Object.keys(macWorkflow().on)).toEqual(['workflow_dispatch']);
  });

  it('runs every job on macOS', () => {
    for (const [name, job] of Object.entries(macWorkflow().jobs)) {
      expect(jobOses(job), `job ${name}`).toEqual(['macos-latest']);
    }
  });
});

describe('pr-checks.yml build-python cache', () => {
  const steps = () => loadWorkflow().jobs['build-python']?.steps ?? [];

  it('keys the cache on the Python sources, dependencies and this workflow', () => {
    const cacheStep = steps().find((step) => step.id === 'python-exe-cache') as
      | { uses?: string; with?: { path?: string; key?: string } }
      | undefined;

    expect(cacheStep?.uses).toMatch(/^actions\/cache@/);
    expect(cacheStep?.with?.path).toBe('dist/');
    for (const input of [
      "'python/**'",
      "'pyproject.toml'",
      "'uv.lock'",
      "'.github/workflows/pr-checks.yml'",
      'runner.os',
      'runner.arch',
    ]) {
      expect(cacheStep?.with?.key).toContain(input);
    }
  });

  it('skips uv and PyInstaller on a cache hit', () => {
    for (const name of ['Setup uv', 'Build Python executable']) {
      const step = steps().find((s) => s.name === name);
      expect(step?.if, name).toBe(
        "steps.python-exe-cache.outputs.cache-hit != 'true'"
      );
    }
  });

  it('fails the upload if dist/ is empty', () => {
    const upload = steps().find((s) => s.name === 'Upload Python executable');

    expect(upload?.with?.['if-no-files-found']).toBe('error');
  });
});

describe('pr-checks.yml E2E dev server start', () => {
  it('waits for the dev server instead of sleeping', () => {
    const job = loadWorkflow().jobs['test-e2e-dev'];
    const startSteps = (job?.steps ?? []).filter((step) =>
      step.run?.includes('npm run start')
    );

    expect(startSteps.length).toBeGreaterThan(0);
    for (const step of startSteps) {
      expect(step.run).toContain('node scripts/wait-for-dev-server.js');
      expect(step.run).not.toMatch(/\bsleep \d+/);
    }
  });
});
