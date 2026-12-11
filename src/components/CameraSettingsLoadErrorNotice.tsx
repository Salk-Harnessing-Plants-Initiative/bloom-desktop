/**
 * Shown on the station's Camera Settings page instead of the form when the saved
 * settings file can't be read, so defaults are never applied over it unasked (#532).
 */

interface CameraSettingsLoadErrorNoticeProps {
  /** Why the saved settings file can't be used. */
  error: string;
  onRetry: () => void;
  onStartFromDefaults: () => void;
}

export function CameraSettingsLoadErrorNotice({
  error,
  onRetry,
  onStartFromDefaults,
}: CameraSettingsLoadErrorNoticeProps) {
  return (
    <div className="space-y-3">
      <p role="alert" className="font-medium text-red-600">
        Couldn&apos;t read this station&apos;s saved camera settings: {error}
      </p>
      <p className="text-sm text-gray-600">
        The settings are in camera-settings.json in the station&apos;s .bloom
        folder. Fix the file and press Retry, or start from the default
        settings: when they are applied, a copy of the current file is kept next
        to it.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-gray-300 px-3 py-1 hover:bg-gray-50"
        >
          Retry
        </button>
        <button
          type="button"
          onClick={onStartFromDefaults}
          className="rounded-md border border-gray-300 px-3 py-1 hover:bg-gray-50"
        >
          Start from defaults
        </button>
      </div>
    </div>
  );
}
