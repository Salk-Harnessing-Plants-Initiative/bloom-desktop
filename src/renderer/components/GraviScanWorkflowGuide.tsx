import { useNavigate } from 'react-router-dom';

interface DailyWorkflowStep {
  id: string;
  title: string;
  description: string;
  route: string;
  icon: string;
  primary?: boolean;
}

const DAILY_STEPS: DailyWorkflowStep[] = [
  {
    id: 'configure-scanner',
    title: 'Configure Scanner',
    description:
      'Check scanner detection and connection health — especially after moving cables or a prior scan failure',
    route: '/configure-scanner',
    icon: '🔌',
  },
  {
    id: 'capture-scan',
    title: 'Capture Scan',
    description: 'Capture a time-lapse scan',
    route: '/capture-scan',
    icon: '🔄',
    primary: true,
  },
  {
    id: 'browse-graviscans',
    title: 'Browse GraviScans',
    description: 'Review and manage captured scans',
    route: '/browse-graviscans',
    icon: '📋',
  },
];

const SETUP_STEPS: DailyWorkflowStep[] = [
  {
    id: 'scientists',
    title: 'Scientists',
    description: 'Register the scientists running experiments',
    route: '/scientists',
    icon: '👥',
  },
  {
    id: 'phenotypers',
    title: 'Phenotypers',
    description: 'Add the people operating the scanner',
    route: '/phenotypers',
    icon: '🧑',
  },
  {
    id: 'metadata',
    title: 'Metadata',
    description: 'Configure experiment metadata fields',
    route: '/metadata',
    icon: '📝',
  },
  {
    id: 'experiments',
    title: 'Experiments',
    description: 'Create experiments to run on the scanner',
    route: '/experiments',
    icon: '🧪',
  },
];

/**
 * Setup steps that can't be opened during a scan: they change a wave's
 * metadata links and so its plate assignments, which the running scan has
 * already recorded. The sidebar blocks the same two pages (Layout.tsx).
 */
const UNAVAILABLE_DURING_SCAN = new Set(['metadata', 'experiments']);
export const UNAVAILABLE_DURING_SCAN_HINT =
  'Not available while a scan is in progress';

interface GraviScanWorkflowGuideProps {
  /** A GraviScan scan session is running (see useGraviScanActive). */
  scanActive?: boolean;
}

/**
 * GraviScan-only workflow guide. Restructures the prior flat numbered
 * list into a prominent Daily Workflow section (scanner check, capture,
 * browse) and a less-prominent, unordered Setup section (#328 piece 2) —
 * mirrors CylinderScanWorkflowGuide.tsx's pattern (#175).
 */
export function GraviScanWorkflowGuide({
  scanActive = false,
}: GraviScanWorkflowGuideProps) {
  const navigate = useNavigate();

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold mb-4 text-gray-700">
          Daily Workflow
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {DAILY_STEPS.map((step) => (
            <button
              key={step.id}
              onClick={() => navigate(step.route)}
              data-testid={`workflow-step-${step.id}`}
              className={`flex items-start gap-4 p-4 rounded-lg text-left cursor-pointer border transition-all ${
                step.primary
                  ? 'bg-lime-700 border-lime-700 hover:bg-lime-800 shadow-md'
                  : 'bg-white border-gray-200 shadow hover:shadow-md hover:bg-lime-50'
              }`}
            >
              <div>
                <h3
                  className={`font-semibold ${step.primary ? 'text-white' : 'text-gray-800'}`}
                >
                  <span className="mr-2">{step.icon}</span>
                  {step.title}
                </h3>
                <p
                  className={`text-sm mt-1 ${step.primary ? 'text-lime-50' : 'text-gray-600'}`}
                >
                  {step.description}
                </p>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div>
        <h2 className="text-lg font-medium mb-4 text-gray-500">Setup</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {SETUP_STEPS.map((step) => {
            const unavailable =
              scanActive && UNAVAILABLE_DURING_SCAN.has(step.id);
            return (
              <button
                key={step.id}
                onClick={() => navigate(step.route)}
                disabled={unavailable}
                title={unavailable ? UNAVAILABLE_DURING_SCAN_HINT : undefined}
                data-testid={`workflow-step-${step.id}`}
                className={`flex items-start gap-4 p-4 bg-white rounded-lg shadow transition-all text-left border border-gray-200 ${
                  unavailable
                    ? 'opacity-50 cursor-not-allowed'
                    : 'hover:shadow-md hover:bg-lime-50 cursor-pointer'
                }`}
              >
                <div>
                  <h3 className="font-semibold text-gray-800">
                    <span className="mr-2">{step.icon}</span>
                    {step.title}
                  </h3>
                  <p className="text-sm text-gray-600 mt-1">
                    {step.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
