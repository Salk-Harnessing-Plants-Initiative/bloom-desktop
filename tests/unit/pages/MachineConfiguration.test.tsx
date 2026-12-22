/**
 * Unit tests for MachineConfiguration page
 *
 * TDD: Tests define expected behavior before implementation.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MachineConfiguration } from '../../../src/renderer/MachineConfiguration';

// Mock window.electron.config
const mockConfigAPI = {
  get: vi.fn(),
  set: vi.fn(),
  testCamera: vi.fn(),
  browseDirectory: vi.fn(),
  exists: vi.fn(),
  fetchScanners: vi.fn(),
  getMode: vi.fn(),
};

// Mock window.electron.camera (camera auto-detection, relocated from
// CameraSettingsForm per #338)
const mockCameraAPI = {
  detectCameras: vi.fn(),
};

// Mock window.electron.python (Check Hardware / Restart Python, relocated
// from Home's PythonStatus per #339)
const mockPythonAPI = {
  checkHardware: vi.fn(),
  restart: vi.fn(),
};

const MOCK_CAMERA = {
  ip_address: 'mock',
  model_name: 'Mock Camera',
  serial_number: '',
  mac_address: '',
  user_defined_name: '',
  friendly_name: 'Mock Camera',
  is_mock: true,
};

// Setup mock before tests
beforeEach(() => {
  vi.clearAllMocks();

  // Setup window.electron mock
  (
    window as unknown as {
      electron: {
        config: typeof mockConfigAPI;
        camera: typeof mockCameraAPI;
        python: typeof mockPythonAPI;
      };
    }
  ).electron = {
    config: mockConfigAPI,
    camera: mockCameraAPI,
    python: mockPythonAPI,
  };

  // Default mock implementations
  mockConfigAPI.getMode.mockResolvedValue({ mode: 'cylinderscan' });
  mockConfigAPI.get.mockResolvedValue({
    config: {
      scanner_mode: 'cylinderscan',
      scanner_name: '',
      camera_ip_address: 'mock',
      scans_dir: '~/.bloom/scans',
      bloom_api_url: 'https://api.bloom.salk.edu/proxy',
      bloom_scanner_username: '',
      bloom_scanner_password: '',
      bloom_anon_key: '',
    },
    hasCredentials: false,
  });

  mockConfigAPI.exists.mockResolvedValue(false);
  mockConfigAPI.set.mockResolvedValue({ success: true });
  mockConfigAPI.testCamera.mockResolvedValue({ success: true });
  mockConfigAPI.browseDirectory.mockResolvedValue(null);

  mockCameraAPI.detectCameras.mockResolvedValue({
    success: true,
    cameras: [MOCK_CAMERA],
  });
  mockPythonAPI.checkHardware.mockResolvedValue({
    camera: { library_available: true, devices_found: 1, available: true },
    daq: { library_available: true, devices_found: 1, available: true },
  });
  mockPythonAPI.restart.mockResolvedValue({ success: true });
});

describe('MachineConfiguration Page', () => {
  describe('First-run state (no credentials)', () => {
    it('should display configuration form directly when no credentials exist', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByText(/Machine Configuration/i)).toBeInTheDocument();
      });

      // Should show form, not login
      expect(screen.getByLabelText(/Scanner Name/i)).toBeInTheDocument();
    });
  });

  describe("Config that can't be read (#532)", () => {
    const readableConfig = {
      config: {
        scanner_mode: 'cylinderscan',
        scanner_name: 'PC2',
        camera_ip_address: 'mock',
        scans_dir: '/data/scans',
        bloom_api_url: 'https://bloom.salk.edu/api',
        bloom_scanner_username: '',
        bloom_scanner_password: '',
        bloom_anon_key: '',
      },
      hasCredentials: false,
    };
    const LOAD_ERROR =
      "Couldn't read the machine configuration (/home/u/.bloom/.env): EACCES: permission denied";

    it('shows the error and Retry, with no form or Save, when .env cannot be read', async () => {
      mockConfigAPI.get.mockResolvedValue({
        ...readableConfig,
        loadError: LOAD_ERROR,
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_ERROR);
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      expect(screen.queryByLabelText(/Scanner Name/i)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Save Configuration/i })
      ).not.toBeInTheDocument();
    });

    it("shows the form with the file's values after Retry once .env can be read", async () => {
      mockConfigAPI.get
        .mockResolvedValueOnce({ ...readableConfig, loadError: LOAD_ERROR })
        .mockResolvedValueOnce(readableConfig);

      render(<MachineConfiguration />, { wrapper: MemoryRouter });
      fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

      expect(
        await screen.findByDisplayValue('/data/scans')
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mockConfigAPI.get).toHaveBeenCalledTimes(2);
    });

    it('shows the error and Retry, not a defaults form, when config.get() rejects', async () => {
      mockConfigAPI.get.mockRejectedValue(new Error('IPC failure'));

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      expect(await screen.findByRole('alert')).toHaveTextContent('IPC failure');
      expect(screen.queryByLabelText(/Scanner Name/i)).not.toBeInTheDocument();
    });
  });

  describe('Configuration form with existing credentials', () => {
    beforeEach(() => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: 'TestScanner',
          camera_ip_address: '10.0.0.50',
          scans_dir: '/data/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: 'test@salk.edu',
          bloom_scanner_password: '',
          bloom_anon_key: 'testkey123',
        },
        hasCredentials: true,
      });
    });

    it('should show configuration form directly without login', async () => {
      // Mock successful scanner fetch
      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [{ name: 'TestScanner' }, { name: 'OtherScanner' }],
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      // Should immediately show config form (no login screen)
      await waitFor(() => {
        expect(screen.getByLabelText(/Scanner Name/i)).toBeInTheDocument();
      });

      // Should NOT have login elements
      expect(screen.queryByText(/Authenticate/i)).not.toBeInTheDocument();

      // Form should show all credential fields
      expect(screen.getByLabelText(/Username/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Password/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Anon Key/i)).toBeInTheDocument();
    });

    it('should pre-fill form with saved values', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      // Should pre-fill hardware and API fields
      await waitFor(() => {
        expect(screen.getByDisplayValue('10.0.0.50')).toBeInTheDocument();
      });

      expect(screen.getByDisplayValue('/data/scans')).toBeInTheDocument();
      expect(screen.getByDisplayValue('test@salk.edu')).toBeInTheDocument();
      expect(screen.getByDisplayValue('testkey123')).toBeInTheDocument();
      expect(
        screen.getByDisplayValue('https://api.bloom.salk.edu/proxy')
      ).toBeInTheDocument();
    });

    it('shows the saved password as a blank field with a keep-existing hint (#391)', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      const password = await screen.findByLabelText(/Password/i);
      expect(password).toHaveValue('');
      expect(password).toHaveAttribute(
        'placeholder',
        'Saved. Leave blank to keep existing'
      );
    });

    it('requires the password again when the Bloom server is changed (#391)', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      const url = await screen.findByDisplayValue(
        'https://api.bloom.salk.edu/proxy'
      );
      fireEvent.change(url, {
        target: { value: 'https://bloom.example.org/api' },
      });

      expect(screen.getByLabelText(/Password/i)).toHaveAttribute(
        'placeholder',
        'Required for this server/account'
      );
      expect(
        screen.getByRole('button', { name: /Fetch Scanners from Bloom/i })
      ).toBeDisabled();
    });

    it('requires the password again when the username is changed (#391)', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      fireEvent.change(await screen.findByLabelText(/Username/i), {
        target: { value: 'other@salk.edu' },
      });

      expect(screen.getByLabelText(/Password/i)).toHaveAttribute(
        'placeholder',
        'Required for this server/account'
      );
    });

    it('shows the password error returned by Save (#391)', async () => {
      mockConfigAPI.set.mockResolvedValue({
        success: false,
        errors: {
          bloom_scanner_password:
            'Enter the password for this Bloom server and account',
        },
      });
      render(<MachineConfiguration />, { wrapper: MemoryRouter });
      await screen.findByLabelText(/Password/i);

      fireEvent.click(
        screen.getByRole('button', { name: /Save Configuration/i })
      );

      expect(
        await screen.findByText(
          'Enter the password for this Bloom server and account'
        )
      ).toBeInTheDocument();
    });

    it('clears a typed password from the form after a successful save (#391)', async () => {
      mockConfigAPI.set.mockResolvedValue({ success: true });
      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [{ name: 'TestScanner' }],
      });
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      const password = await screen.findByLabelText(/Password/i);
      fireEvent.change(password, { target: { value: 'typed-password' } });
      fireEvent.click(
        screen.getByRole('button', { name: /Save Configuration/i })
      );

      await waitFor(() => {
        expect(mockConfigAPI.set).toHaveBeenCalledWith(
          expect.objectContaining({ bloom_scanner_password: 'typed-password' })
        );
      });
      await waitFor(() => expect(password).toHaveValue(''));
      expect(password).toHaveAttribute(
        'placeholder',
        'Saved. Leave blank to keep existing'
      );
    });

    it('enables Fetch scanners with a saved password and a blank field (#391)', async () => {
      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [{ name: 'TestScanner' }],
      });
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      const button = await screen.findByRole('button', {
        name: /Fetch Scanners from Bloom/i,
      });
      expect(button).toBeEnabled();

      fireEvent.click(button);
      await waitFor(() => {
        expect(mockConfigAPI.fetchScanners).toHaveBeenCalledWith(
          'https://api.bloom.salk.edu/proxy',
          expect.objectContaining({ bloom_scanner_password: '' })
        );
      });
    });
  });

  describe('Configuration form', () => {
    beforeEach(() => {
      // First-run state - no credentials yet
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });
    });

    it('asks for a password and keeps Fetch scanners disabled until one is typed (#391)', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      const password = await screen.findByLabelText(/Password/i);
      expect(password).toHaveAttribute('placeholder', 'Enter password');

      fireEvent.change(screen.getByLabelText(/Username/i), {
        target: { value: 'scanner@salk.edu' },
      });
      fireEvent.change(screen.getByLabelText(/Anon Key/i), {
        target: { value: 'anon-key' },
      });
      const button = screen.getByRole('button', {
        name: /Fetch Scanners from Bloom/i,
      });
      expect(button).toBeDisabled();

      fireEvent.change(password, { target: { value: '   ' } });
      expect(button).toBeDisabled();

      fireEvent.change(password, { target: { value: 'typed-password' } });
      expect(button).toBeEnabled();
    });

    it('should display all configuration fields', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Scanner Name/i)).toBeInTheDocument();
      });

      expect(screen.getByLabelText(/Camera IP/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Scans Directory/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/API URL/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Username/i)).toBeInTheDocument();
      // Password field with label
      expect(
        screen.getByLabelText(
          (content, element) =>
            element?.tagName === 'INPUT' && content.includes('Password')
        )
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Anon Key/i)).toBeInTheDocument();
    });

    it('should pre-populate form with existing values', async () => {
      // User has credentials configured
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: 'PBIOBScanner',
          camera_ip_address: '192.168.1.10',
          scans_dir: '/custom/path',
          bloom_api_url: 'https://custom.api.url',
          bloom_scanner_username: 'existing@salk.edu',
          bloom_scanner_password: '',
          bloom_anon_key: 'existingkey',
        },
        hasCredentials: true,
      });

      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [
          { name: 'PBIOBScanner' },
          { name: 'FastScanner' },
          { name: 'SlowScanner' },
          { name: 'Unknown' },
        ],
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      // Should directly show config form with pre-populated values
      await waitFor(() => {
        expect(screen.getByLabelText(/Camera IP/i)).toHaveValue('192.168.1.10');
      });

      expect(screen.getByLabelText(/Scans Directory/i)).toHaveValue(
        '/custom/path'
      );
      expect(screen.getByDisplayValue('existing@salk.edu')).toBeInTheDocument();
      expect(screen.getByDisplayValue('existingkey')).toBeInTheDocument();
    });

    it('should save configuration when Save is clicked', async () => {
      mockConfigAPI.set.mockResolvedValue({ success: true });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Scanner Name/i)).toBeInTheDocument();
      });

      // Fill in required fields
      fireEvent.change(screen.getByLabelText(/Scanner Name/i), {
        target: { value: 'NewScanner' },
      });

      // Click save
      fireEvent.click(
        screen.getByRole('button', { name: /Save Configuration/i })
      );

      await waitFor(() => {
        expect(mockConfigAPI.set).toHaveBeenCalled();
      });
    });

    it('should show validation errors for invalid input', async () => {
      // Scenario: User fills form, fetches scanners, tries to save with empty scanner
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [{ name: 'PBIOBScanner' }, { name: 'FastScanner' }],
      });

      mockConfigAPI.set.mockResolvedValue({
        success: false,
        errors: {
          scanner_mode: 'Scanner mode is required',
          scanner_name: 'Scanner name is required',
        },
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      // Wait for config form to load
      await waitFor(() => {
        expect(screen.getByLabelText(/Username/i)).toBeInTheDocument();
      });

      // Fill in all credentials to enable Fetch Scanners button
      fireEvent.change(screen.getByLabelText(/Username/i), {
        target: { value: 'user@salk.edu' },
      });
      fireEvent.change(screen.getByLabelText(/Password/i), {
        target: { value: 'password' },
      });
      fireEvent.change(screen.getByLabelText(/Anon Key/i), {
        target: { value: 'test-anon-key' },
      });

      // Fetch scanners
      fireEvent.click(
        screen.getByRole('button', { name: /Fetch Scanners from Bloom/i })
      );

      // Wait for scanner list to populate
      await waitFor(() => {
        const scannerSelect = screen.getByLabelText(
          /Scanner Name/i
        ) as HTMLSelectElement;
        expect(scannerSelect.disabled).toBe(false);
      });

      // Change to empty value
      fireEvent.change(screen.getByLabelText(/Scanner Name/i), {
        target: { value: '' },
      });

      // Try to save
      fireEvent.click(
        screen.getByRole('button', { name: /Save Configuration/i })
      );

      await waitFor(() => {
        expect(
          screen.getByText(/Scanner name is required/i)
        ).toBeInTheDocument();
      });
    });

    it('should reset form when Cancel is clicked', async () => {
      // Scenario: User fills form, fetches scanners, makes changes, then cancels
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: 'PBIOBScanner', // Start with a saved scanner
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: 'user@salk.edu',
          bloom_scanner_password: 'password',
          bloom_anon_key: 'test-anon-key',
        },
        hasCredentials: true,
      });

      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [
          { name: 'PBIOBScanner' },
          { name: 'FastScanner' },
          { name: 'SlowScanner' },
        ],
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      // Wait for config form to load
      await waitFor(() => {
        expect(screen.getByLabelText(/Username/i)).toBeInTheDocument();
      });

      // Fetch scanners
      fireEvent.click(
        screen.getByRole('button', { name: /Fetch Scanners from Bloom/i })
      );

      // Wait for scanner list to populate
      await waitFor(() => {
        const scannerSelect = screen.getByLabelText(
          /Scanner Name/i
        ) as HTMLSelectElement;
        expect(scannerSelect.disabled).toBe(false);
      });

      // Change scanner selection
      fireEvent.change(screen.getByLabelText(/Scanner Name/i), {
        target: { value: 'FastScanner' },
      });

      expect(screen.getByLabelText(/Scanner Name/i)).toHaveValue('FastScanner');

      // Click cancel
      fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));

      // Should reset to original
      await waitFor(() => {
        expect(screen.getByLabelText(/Scanner Name/i)).toHaveValue(
          'PBIOBScanner'
        );
      });
    });
  });

  describe('Camera test', () => {
    beforeEach(() => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });
    });

    it('links to the station camera settings, for developers (#483)', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      expect(
        await screen.findByRole('link', { name: 'Station camera settings →' })
      ).toHaveAttribute('href', '/camera-settings?station=1');
    });

    it.each([
      ['first run', ''],
      ['a GraviScan app being switched to CylinderScan', 'graviscan'],
    ])(
      'hides the station camera settings link on %s, where that page is not routed',
      async (_case, runningMode) => {
        mockConfigAPI.getMode.mockResolvedValue({ mode: runningMode });
        render(<MachineConfiguration />, { wrapper: MemoryRouter });

        // The Hardware section shows (the form's mode is CylinderScan), but no link.
        await waitFor(() =>
          expect(screen.getByLabelText(/Camera IP/i)).toBeInTheDocument()
        );
        expect(
          screen.queryByRole('link', { name: /Station camera settings/ })
        ).not.toBeInTheDocument();
      }
    );

    it('should test camera connection when Test Connection is clicked', async () => {
      mockConfigAPI.testCamera.mockResolvedValue({ success: true });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Camera IP/i)).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /Test Connection/i }));

      await waitFor(() => {
        // Config has camera_ip_address: 'mock'
        expect(mockConfigAPI.testCamera).toHaveBeenCalledWith('mock');
      });
    });

    it('should show success message when camera test succeeds', async () => {
      mockConfigAPI.testCamera.mockResolvedValue({ success: true });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Camera IP/i)).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /Test Connection/i }));

      await waitFor(() => {
        expect(screen.getByText(/Connected/i)).toBeInTheDocument();
      });
    });

    it('should show error message when camera test fails', async () => {
      mockConfigAPI.testCamera.mockResolvedValue({
        success: false,
        error: 'Connection refused',
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Camera IP/i)).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /Test Connection/i }));

      await waitFor(() => {
        expect(screen.getByText(/Connection refused/i)).toBeInTheDocument();
      });
    });
  });

  describe('Directory browser', () => {
    beforeEach(() => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });
    });

    it('should open directory browser when Browse is clicked', async () => {
      mockConfigAPI.browseDirectory.mockResolvedValue('/selected/path');

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Scans Directory/i)).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /Browse/i }));

      await waitFor(() => {
        expect(mockConfigAPI.browseDirectory).toHaveBeenCalled();
      });
    });

    it('should update field when directory is selected', async () => {
      mockConfigAPI.browseDirectory.mockResolvedValue('/selected/path');

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Scans Directory/i)).toHaveValue(
          '~/.bloom/scans'
        );
      });

      fireEvent.click(screen.getByRole('button', { name: /Browse/i }));

      await waitFor(() => {
        expect(screen.getByLabelText(/Scans Directory/i)).toHaveValue(
          '/selected/path'
        );
      });
    });

    it('should not change field when browser is cancelled', async () => {
      mockConfigAPI.browseDirectory.mockResolvedValue(null);

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Scans Directory/i)).toHaveValue(
          '~/.bloom/scans'
        );
      });

      fireEvent.click(screen.getByRole('button', { name: /Browse/i }));

      await waitFor(() => {
        expect(mockConfigAPI.browseDirectory).toHaveBeenCalled();
      });

      // Should still have original value
      expect(screen.getByLabelText(/Scans Directory/i)).toHaveValue(
        '~/.bloom/scans'
      );
    });
  });

  describe('Scanner Name Dropdown', () => {
    // This test verifies the fetch is called (even though user sees login screen)
    it('should NOT fetch scanners on mount (requires user to click button)', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: 'user@salk.edu',
          bloom_scanner_password: 'password',
          bloom_anon_key: 'test-key',
        },
        hasCredentials: true,
      });

      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [
          { name: 'PBIOBScanner' },
          { name: 'FastScanner' },
          { name: 'SlowScanner' },
          { name: 'Unknown' },
        ],
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      // Wait for form to render
      await waitFor(() => {
        expect(screen.getByLabelText(/Username/i)).toBeInTheDocument();
      });

      // Fetch should NOT be called on mount - user must click button
      expect(mockConfigAPI.fetchScanners).not.toHaveBeenCalled();
    });

    it('should display scanner dropdown when scanners fetched', async () => {
      // First-run scenario: no credentials, so shows config form immediately
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        const dropdown = screen.getByLabelText(/Scanner Name/i);
        expect(dropdown.tagName).toBe('SELECT');
      });
    });

    it('should not fetch scanners when no credentials configured', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(screen.getByLabelText(/Scanner Name/i)).toBeInTheDocument();
      });

      expect(mockConfigAPI.fetchScanners).not.toHaveBeenCalled();
    });

    it('should show message when no credentials configured', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(
          screen.getByText(/Configure Bloom API credentials/i)
        ).toBeInTheDocument();
      });
    });
  });

  describe('Fetch Scanners Button', () => {
    it('should display "Fetch Scanners from Bloom" button', async () => {
      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /Fetch Scanners from Bloom/i })
        ).toBeInTheDocument();
      });
    });

    it('should have button disabled when credentials are incomplete', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        const button = screen.getByRole('button', {
          name: /Fetch Scanners from Bloom/i,
        });
        expect(button).toBeDisabled();
      });
    });

    it('should enable button when all credentials are present', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      // Wait for form to load
      await waitFor(() => {
        expect(screen.getByLabelText(/Password/i)).toBeInTheDocument();
      });

      // Fill in all required credentials
      fireEvent.change(screen.getByLabelText(/Username/i), {
        target: { value: 'user@salk.edu' },
      });
      fireEvent.change(screen.getByLabelText(/Password/i), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByLabelText(/Anon Key/i), {
        target: { value: 'test-anon-key' },
      });

      // Button should now be enabled
      await waitFor(() => {
        const button = screen.getByRole('button', {
          name: /Fetch Scanners from Bloom/i,
        }) as HTMLButtonElement;
        expect(button.disabled).toBe(false);
      });
    });

    it('should call fetchScanners when button is clicked', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [
          { id: 1, name: 'FastScanner' },
          { id: 2, name: 'SlowScanner' },
        ],
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /Fetch Scanners from Bloom/i })
        ).toBeInTheDocument();
      });

      // Fill in all credentials to enable button
      fireEvent.change(screen.getByLabelText(/Username/i), {
        target: { value: 'user@salk.edu' },
      });
      fireEvent.change(screen.getByLabelText(/Password/i), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByLabelText(/Anon Key/i), {
        target: { value: 'test-anon-key' },
      });

      const button = screen.getByRole('button', {
        name: /Fetch Scanners from Bloom/i,
      });
      fireEvent.click(button);

      await waitFor(() => {
        expect(mockConfigAPI.fetchScanners).toHaveBeenCalled();
      });
    });

    it('should show loading state while fetching', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      // Delay the resolution to capture loading state
      mockConfigAPI.fetchScanners.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve({
                  success: true,
                  scanners: [{ id: 1, name: 'FastScanner' }],
                }),
              100
            )
          )
      );

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /Fetch Scanners from Bloom/i })
        ).toBeInTheDocument();
      });

      // Fill in all credentials to enable button
      fireEvent.change(screen.getByLabelText(/Username/i), {
        target: { value: 'user@salk.edu' },
      });
      fireEvent.change(screen.getByLabelText(/Password/i), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByLabelText(/Anon Key/i), {
        target: { value: 'test-anon-key' },
      });

      const button = screen.getByRole('button', {
        name: /Fetch Scanners from Bloom/i,
      });
      fireEvent.click(button);

      // Should show loading text
      await waitFor(() => {
        expect(screen.getByText(/Fetching scanners.../i)).toBeInTheDocument();
      });

      // Wait for the mock's setTimeout(100) to resolve and the component to
      // settle before the test ends — otherwise that pending real timer
      // outlives this test, and its resolution (calling setScannerListLoading
      // in fetchScanners' `finally`) can fire after RTL's cleanup() has
      // already unmounted/torn down this test's environment, surfacing as
      // an unhandled "window is not defined" rejection attributed to
      // whichever test happens to be running next.
      await waitFor(() => {
        expect(
          screen.queryByText(/Fetching scanners.../i)
        ).not.toBeInTheDocument();
      });
    });

    it('should show success message after successful fetch', async () => {
      mockConfigAPI.get.mockResolvedValue({
        config: {
          scanner_mode: 'cylinderscan',
          scanner_name: '',
          camera_ip_address: 'mock',
          scans_dir: '~/.bloom/scans',
          bloom_api_url: 'https://api.bloom.salk.edu/proxy',
          bloom_scanner_username: '',
          bloom_scanner_password: '',
          bloom_anon_key: '',
        },
        hasCredentials: false,
      });

      mockConfigAPI.fetchScanners.mockResolvedValue({
        success: true,
        scanners: [
          { id: 1, name: 'FastScanner' },
          { id: 2, name: 'SlowScanner' },
          { id: 3, name: 'Unknown' },
        ],
      });

      render(<MachineConfiguration />, { wrapper: MemoryRouter });

      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /Fetch Scanners from Bloom/i })
        ).toBeInTheDocument();
      });

      // Fill in all credentials to enable button
      fireEvent.change(screen.getByLabelText(/Username/i), {
        target: { value: 'user@salk.edu' },
      });
      fireEvent.change(screen.getByLabelText(/Password/i), {
        target: { value: 'password123' },
      });
      fireEvent.change(screen.getByLabelText(/Anon Key/i), {
        target: { value: 'test-anon-key' },
      });

      const button = screen.getByRole('button', {
        name: /Fetch Scanners from Bloom/i,
      });
      fireEvent.click(button);

      await waitFor(() => {
        expect(screen.getByText(/Found 3 scanners/i)).toBeInTheDocument();
      });
    });
  });
});

describe('MachineConfiguration color palette', () => {
  it('uses focus:ring-lime-500 on text inputs, not blue', async () => {
    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(screen.getByLabelText(/Scanner Name/i)).toBeInTheDocument();
    });

    const cameraIp = screen.getByLabelText(/Camera IP/i);
    const scansDir = screen.getByLabelText(/Scans Directory/i);
    const username = screen.getByLabelText(/Username/i);
    const apiUrl = screen.getByLabelText(/API URL/i);

    [cameraIp, scansDir, username, apiUrl].forEach((el) => {
      expect(el.className).toContain('focus:ring-lime-500');
      expect(el.className).not.toContain('focus:ring-blue-500');
    });
  });

  it('uses lime on the checkboxes and primary buttons, not blue', async () => {
    mockConfigAPI.get.mockResolvedValue({
      config: {
        scanner_mode: 'cylinderscan',
        scanner_name: 'PBIOBScanner',
        camera_ip_address: '10.0.0.50',
        scans_dir: '/data/scans',
        bloom_api_url: 'https://api.bloom.salk.edu/proxy',
        bloom_scanner_username: 'test@salk.edu',
        bloom_scanner_password: '',
        bloom_anon_key: 'testkey123',
      },
      hasCredentials: true,
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Save Configuration/i })
      ).toBeInTheDocument();
    });

    const saveButton = screen.getByRole('button', {
      name: /Save Configuration/i,
    });
    expect(saveButton.className).toContain('bg-lime-700');
    expect(saveButton.className).not.toContain('bg-blue-600');

    const fetchButton = screen.getByRole('button', {
      name: /Fetch Scanners from Bloom/i,
    });
    expect(fetchButton.className).toContain('bg-lime-700');
    expect(fetchButton.className).not.toContain('bg-blue-600');
  });
});

describe('MachineConfiguration scanner-mode radio color', () => {
  it('uses text-lime-700 (accent color) on the scanner-mode radio buttons, not blue', async () => {
    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(screen.getByText('CylinderScan')).toBeInTheDocument();
    });

    const cylinderRadio = screen.getByDisplayValue('cylinderscan');
    const graviRadio = screen.getByDisplayValue('graviscan');

    [cylinderRadio, graviRadio].forEach((el) => {
      expect(el.className).toContain('text-lime-700');
      expect(el.className).not.toContain('text-blue-600');
    });
  });
});

describe('MachineConfiguration Hardware section — camera detection (#338)', () => {
  it('(a) detects cameras on mount and always includes the mock camera in the dropdown', async () => {
    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(mockCameraAPI.detectCameras).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByText('Mock Camera')).toBeInTheDocument();
    });
  });

  it('the manual "Detect Cameras" button re-triggers detection on demand', async () => {
    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(mockCameraAPI.detectCameras).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /Detect Cameras/i }));

    await waitFor(() => {
      expect(mockCameraAPI.detectCameras).toHaveBeenCalledTimes(2);
    });
  });

  it('shows a camera-detection error message when detection fails, distinct from zero-cameras-found', async () => {
    mockCameraAPI.detectCameras.mockResolvedValue({
      success: false,
      cameras: [],
      error: 'Camera subprocess unavailable',
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(
        screen.getByText('Camera subprocess unavailable')
      ).toBeInTheDocument();
    });
  });

  it('(b) selecting a detected camera sets camera_ip_address and Test Connection targets it', async () => {
    mockCameraAPI.detectCameras.mockResolvedValue({
      success: true,
      cameras: [
        {
          ip_address: 'mock',
          model_name: 'Mock Camera',
          serial_number: '',
          mac_address: '',
          user_defined_name: '',
          friendly_name: 'Mock Camera',
          is_mock: true,
        },
        {
          ip_address: '10.0.0.77',
          model_name: 'acA2000-50gm',
          serial_number: 'SN123',
          mac_address: '00:11:22:33:44:55',
          user_defined_name: '',
          friendly_name: 'acA2000-50gm (10.0.0.77)',
          is_mock: false,
        },
      ],
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(screen.getByText('acA2000-50gm (10.0.0.77)')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Camera IP/i), {
      target: { value: '10.0.0.77' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Test Connection/i }));

    await waitFor(() => {
      expect(mockConfigAPI.testCamera).toHaveBeenCalledWith('10.0.0.77');
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Save Configuration/i })
    );

    await waitFor(() => {
      expect(mockConfigAPI.set).toHaveBeenCalledWith(
        expect.objectContaining({ camera_ip_address: '10.0.0.77' })
      );
    });
  });

  it('(c) choosing Manual Entry reveals a free-text input that still saves via config.set', async () => {
    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(screen.getByText('Mock Camera')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Camera IP/i), {
      target: { value: 'manual' },
    });

    const manualInput = await screen.findByLabelText(/Camera IP/i);
    fireEvent.change(manualInput, { target: { value: '10.0.0.99' } });

    fireEvent.click(
      screen.getByRole('button', { name: /Save Configuration/i })
    );

    await waitFor(() => {
      expect(mockConfigAPI.set).toHaveBeenCalledWith(
        expect.objectContaining({ camera_ip_address: '10.0.0.99' })
      );
    });
  });

  it('(d) zero detected cameras falls back to manual entry', async () => {
    mockCameraAPI.detectCameras.mockResolvedValue({
      success: true,
      cameras: [],
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(mockCameraAPI.detectCameras).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/Camera IP/i)).toHaveAttribute(
        'type',
        'text'
      );
    });
  });

  it('(e) a rejected camera:detect-cameras promise also falls back to manual entry without throwing', async () => {
    mockCameraAPI.detectCameras.mockRejectedValue(new Error('IPC failure'));

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(mockCameraAPI.detectCameras).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/Camera IP/i)).toHaveAttribute(
        'type',
        'text'
      );
    });
  });

  it('(f) a previously-saved camera IP not in the detected list pre-fills manual entry, not blank or mock', async () => {
    mockConfigAPI.get.mockResolvedValue({
      config: {
        scanner_mode: 'cylinderscan',
        scanner_name: '',
        camera_ip_address: '10.0.0.55',
        scans_dir: '~/.bloom/scans',
        bloom_api_url: 'https://api.bloom.salk.edu/proxy',
        bloom_scanner_username: '',
        bloom_scanner_password: '',
        bloom_anon_key: '',
      },
      hasCredentials: false,
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(mockCameraAPI.detectCameras).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/Camera IP/i)).toHaveValue('10.0.0.55');
    });
  });

  it('(g) a previously-saved camera IP matching a detected camera pre-selects it in the dropdown', async () => {
    mockConfigAPI.get.mockResolvedValue({
      config: {
        scanner_mode: 'cylinderscan',
        scanner_name: '',
        camera_ip_address: '10.0.0.77',
        scans_dir: '~/.bloom/scans',
        bloom_api_url: 'https://api.bloom.salk.edu/proxy',
        bloom_scanner_username: '',
        bloom_scanner_password: '',
        bloom_anon_key: '',
      },
      hasCredentials: false,
    });
    mockCameraAPI.detectCameras.mockResolvedValue({
      success: true,
      cameras: [
        {
          ip_address: 'mock',
          model_name: 'Mock Camera',
          serial_number: '',
          mac_address: '',
          user_defined_name: '',
          friendly_name: 'Mock Camera',
          is_mock: true,
        },
        {
          ip_address: '10.0.0.77',
          model_name: 'acA2000-50gm',
          serial_number: 'SN123',
          mac_address: '00:11:22:33:44:55',
          user_defined_name: '',
          friendly_name: 'acA2000-50gm (10.0.0.77)',
          is_mock: false,
        },
      ],
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    // Both conditions must hold in the SAME poll: a transient manual-entry
    // <input> can briefly carry the same value before the detection effect
    // resolves and swaps it for the <select> — asserting the tag separately
    // afterward races that swap (passed locally, flaked on Linux CI).
    await waitFor(() => {
      const field = screen.getByLabelText(/Camera IP/i);
      expect(field.tagName).toBe('SELECT');
      expect(field).toHaveValue('10.0.0.77');
    });
  });
});

describe('MachineConfiguration Hardware Diagnostics (#339)', () => {
  it('(h) Check Hardware invokes python:check-hardware and displays the result', async () => {
    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Check Hardware/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Check Hardware/i }));

    await waitFor(() => {
      expect(mockPythonAPI.checkHardware).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getAllByText(/device\(s\) found/i).length).toBeGreaterThan(
        0
      );
    });
  });

  it('(i) Restart Python confirms before restarting, and only restarts if confirmed', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Restart Python/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Restart Python/i }));

    expect(confirmSpy).toHaveBeenCalled();
    expect(mockPythonAPI.restart).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: /Restart Python/i }));

    await waitFor(() => {
      expect(mockPythonAPI.restart).toHaveBeenCalled();
    });

    confirmSpy.mockRestore();
  });

  it('surfaces an error when python:check-hardware rejects', async () => {
    mockPythonAPI.checkHardware.mockRejectedValue(new Error('IPC failure'));

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Check Hardware/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Check Hardware/i }));

    await waitFor(() => {
      expect(screen.getByText('IPC failure')).toBeInTheDocument();
    });
  });

  it('surfaces an error when python:restart rejects', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockPythonAPI.restart.mockRejectedValue(new Error('restart IPC failure'));

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Restart Python/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Restart Python/i }));

    await waitFor(() => {
      expect(screen.getByText('restart IPC failure')).toBeInTheDocument();
    });

    confirmSpy.mockRestore();
  });

  it('surfaces an error when python:restart resolves with success: false', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockPythonAPI.restart.mockResolvedValue({
      success: false,
      error: 'Python executable not found',
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Restart Python/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Restart Python/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Python executable not found')
      ).toBeInTheDocument();
    });

    confirmSpy.mockRestore();
  });

  it('Test Connection targets the manually-entered IP when in manual-entry mode', async () => {
    mockCameraAPI.detectCameras.mockResolvedValue({
      success: true,
      cameras: [],
    });

    render(<MachineConfiguration />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(screen.getByLabelText(/Camera IP/i)).toHaveAttribute(
        'type',
        'text'
      );
    });

    fireEvent.change(screen.getByLabelText(/Camera IP/i), {
      target: { value: '10.0.0.88' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Test Connection/i }));

    await waitFor(() => {
      expect(mockConfigAPI.testCamera).toHaveBeenCalledWith('10.0.0.88');
    });
  });
});

describe('Connect to Bloom', () => {
  const baseConfig = {
    scanner_mode: 'cylinderscan',
    scanner_name: '',
    camera_ip_address: 'mock',
    scans_dir: '~/.bloom/scans',
    bloom_api_url: 'https://api.bloom.salk.edu/proxy',
    bloom_scanner_username: 'scanner@salk.edu',
    bloom_scanner_password: '',
    bloom_anon_key: 'anon-key',
    num_frames: 72,
    seconds_per_rot: 7,
  };

  function loadWith(overrides: Record<string, unknown>) {
    mockConfigAPI.get.mockResolvedValue({
      config: { ...baseConfig, ...overrides },
      hasCredentials: true,
    });
  }

  async function renderPage() {
    render(<MachineConfiguration />, { wrapper: MemoryRouter });
    return screen.findByRole('checkbox', { name: /Connect to Bloom/i });
  }

  it.each(['cylinderscan', 'graviscan'])(
    'shows the switch, on by default, in %s mode',
    async (mode) => {
      loadWith({ scanner_mode: mode });
      const toggle = await renderPage();
      expect(toggle).toBeChecked();
      expect(screen.getByLabelText(/Username/i)).toBeInTheDocument();
    }
  );

  it('with Bloom off, hides the Bloom fields and types the scanner name', async () => {
    loadWith({ bloom_not_connected: true, scanner_name: 'Nottingham-1' });
    const toggle = await renderPage();

    expect(toggle).not.toBeChecked();
    expect(screen.queryByLabelText(/Username/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Anon Key/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Fetch Scanners from Bloom/i })
    ).not.toBeInTheDocument();
    const name = screen.getByLabelText(/Scanner Name/i);
    expect(name.tagName).toBe('INPUT');
    expect(name).toHaveValue('Nottingham-1');
    expect(mockConfigAPI.fetchScanners).not.toHaveBeenCalled();
  });

  it('turning Bloom off saves the typed name without fetching scanners', async () => {
    loadWith({});
    const toggle = await renderPage();

    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText(/Scanner Name/i), {
      target: { value: 'Nottingham-1' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Save Configuration/i })
    );

    await waitFor(() => expect(mockConfigAPI.set).toHaveBeenCalled());
    expect(mockConfigAPI.set.mock.calls[0][0]).toMatchObject({
      bloom_not_connected: true,
      scanner_name: 'Nottingham-1',
    });
    expect(mockConfigAPI.fetchScanners).not.toHaveBeenCalled();
    expect(
      await screen.findByTestId('restart-required-notice')
    ).toHaveTextContent(/^Bloom connection changed — restart the application/);
  });

  it('turning Bloom back on asks for a restart too', async () => {
    loadWith({ bloom_not_connected: true, scanner_name: 'Nottingham-1' });
    const toggle = await renderPage();

    fireEvent.click(toggle);
    fireEvent.click(
      screen.getByRole('button', { name: /Save Configuration/i })
    );

    await waitFor(() => expect(mockConfigAPI.set).toHaveBeenCalled());
    expect(mockConfigAPI.set.mock.calls[0][0]).toMatchObject({
      bloom_not_connected: false,
    });
    expect(
      await screen.findByTestId('restart-required-notice')
    ).toHaveTextContent(/^Bloom connection changed — restart the application/);
  });

  it('names the scanner mode when only the mode changed', async () => {
    loadWith({});
    await renderPage();

    fireEvent.click(screen.getByRole('radio', { name: /GraviScan/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /Save Configuration/i })
    );

    expect(
      await screen.findByTestId('restart-required-notice')
    ).toHaveTextContent(/^Scanner Mode changed — restart the application/);
  });

  it('names both when the mode and the Bloom connection changed', async () => {
    loadWith({});
    const toggle = await renderPage();

    fireEvent.click(screen.getByRole('radio', { name: /GraviScan/i }));
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText(/Scanner Name/i), {
      target: { value: 'Nottingham-1' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Save Configuration/i })
    );

    expect(
      await screen.findByTestId('restart-required-notice')
    ).toHaveTextContent(
      /^Scanner Mode and Bloom connection changed — restart the application/
    );
  });
});
