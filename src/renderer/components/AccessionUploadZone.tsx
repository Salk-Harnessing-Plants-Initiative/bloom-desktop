/**
 * The top of the accession upload form: the file picker, "Loading file..." while it
 * is read, and the form's error or status message ("Uploading...", "Done uploading!").
 */

import type { RefObject } from 'react';

interface AccessionUploadZoneProps {
  fileInputRef: RefObject<HTMLInputElement>;
  onFile: (file: File | null) => void;
  disabled: boolean;
  loading: boolean;
  error: string | null;
  message: string | null;
}

export function AccessionUploadZone({
  fileInputRef,
  onFile,
  disabled,
  loading,
  error,
  message,
}: AccessionUploadZoneProps) {
  return (
    <>
      <div
        data-testid="excel-upload-zone"
        className="p-6 border-2 border-dashed border-gray-300 rounded-lg bg-gray-50 hover:border-gray-400 transition-colors"
      >
        <div className="text-center">
          <p className="text-sm text-gray-600 font-medium mb-2">
            Upload Excel File
          </p>
          <p className="text-xs text-gray-500 mb-4">
            Drag and drop or click to select XLSX/XLS files (max 15MB)
          </p>

          <input
            ref={fileInputRef}
            type="file"
            data-testid="file-input"
            accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            onChange={(e) => onFile(e.target.files?.[0] || null)}
            disabled={disabled}
            className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-medium file:bg-lime-50 file:text-lime-700 hover:file:bg-lime-100 cursor-pointer"
          />
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center py-4">
          <svg
            className="animate-spin h-5 w-5 text-gray-600 mr-2"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
              fill="none"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
          <span className="text-sm text-gray-600">Loading file...</span>
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}

      {message && !error && (
        <div className="p-3 bg-green-50 border border-green-200 rounded-md">
          <p className="text-sm text-green-600">{message}</p>
        </div>
      )}
    </>
  );
}
