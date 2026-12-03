/**
 * AccessionFileUpload Component
 *
 * Provides drag-and-drop Excel file upload for bulk-creating plant-to-genotype
 * mappings. Features include:
 * - Drag-and-drop file upload (XLSX/XLS)
 * - File size validation (max 15MB)
 * - Sheet selection for multi-sheet files
 * - Column mapping (Plant ID + Genotype ID)
 * - Visual column highlighting (green/blue)
 * - A preview of every row, editable in place, checked as the user edits
 *   (file name, barcode characters, duplicates, half-filled rows); Upload waits
 *   until nothing is wrong, and sends the edited rows
 * - Batch processing with progress indicator
 */

import { useState, useRef, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { AccessionUploadPreview } from './AccessionUploadPreview';
import {
  checkAccessionFile,
  type AccessionUploadRow,
} from '../../utils/accession-file-rules';

const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15MB
/** Spreadsheet rows start under the header, which is row 1. */
const FIRST_DATA_ROW = 2;

interface AccessionFileUploadProps {
  onUploadComplete: () => void;
  /** Accession files already in the app; a new one can't repeat their names. */
  existingNames?: readonly string[];
}

const NO_NAMES: readonly string[] = [];

export function AccessionFileUpload({
  onUploadComplete,
  existingNames = NO_NAMES,
}: AccessionFileUploadProps) {
  // File state
  const [fileName, setFileName] = useState<string | null>(null);
  // The name the file is saved under; starts as the file's name, can be fixed here.
  const [uploadName, setUploadName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Workbook state
  const workbookRef = useRef<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string | null>(null);

  // Column state
  const [columns, setColumns] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [selectedAccessionCol, setSelectedAccessionCol] = useState<
    string | null
  >(null);

  // Upload state
  const [isUploading, setIsUploading] = useState(false);
  // Set once the file is saved, until the form resets: a second click in that pause
  // would be refused as a duplicate name and hide "Done uploading!".
  const [uploaded, setUploaded] = useState(false);
  const locked = isUploading || uploaded;
  const [message, setMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const plantIdIndex = selectedPlantId ? columns.indexOf(selectedPlantId) : -1;
  const accessionIndex = selectedAccessionCol
    ? columns.indexOf(selectedAccessionCol)
    : -1;
  const sameColumn =
    selectedPlantId !== null && selectedPlantId === selectedAccessionCol;
  const columnsChosen =
    plantIdIndex !== -1 && accessionIndex !== -1 && !sameColumn;

  // The rows as they'll be uploaded, numbered as the spreadsheet shows them.
  const rows = useMemo<AccessionUploadRow[]>(
    () =>
      columnsChosen
        ? data.map((cells, i) => ({
            row: i + FIRST_DATA_ROW,
            plant_barcode: cells[plantIdIndex] ?? '',
            accession_name: cells[accessionIndex] ?? '',
          }))
        : [],
    [columnsChosen, data, plantIdIndex, accessionIndex]
  );
  const problems = useMemo(
    () =>
      columnsChosen
        ? checkAccessionFile({ fileName: uploadName, rows, existingNames })
        : [],
    [columnsChosen, uploadName, rows, existingNames]
  );

  const isUploadDisabled = !columnsChosen || problems.length > 0;
  const hasFile = fileName !== null;
  const hasMultipleSheets = sheetNames.length > 1;

  /**
   * Reset all state
   */
  const resetForm = useCallback(() => {
    setFileName(null);
    setUploadName('');
    setLoading(false);
    setError(null);
    workbookRef.current = null;
    setSheetNames([]);
    setSelectedSheet(null);
    setColumns([]);
    setData([]);
    setSelectedPlantId(null);
    setSelectedAccessionCol(null);
    setIsUploading(false);
    setUploaded(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  /**
   * Parse sheet data
   */
  const parseSheet = useCallback(
    (workbook: XLSX.WorkBook, sheetName: string) => {
      const ws = workbook.Sheets[sheetName];
      const jsonData = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 });

      if (jsonData.length === 0) {
        setColumns([]);
        setData([]);
        return;
      }

      // First row is headers
      const headers = (jsonData[0] || []).map((h) => String(h ?? ''));
      setColumns(headers);

      // Every data row: the preview shows them all and the upload sends them.
      const rows = jsonData
        .slice(1)
        .map((row) => (row || []).map((cell) => String(cell ?? '')));
      setData(rows);

      // Reset column selections when sheet changes
      setSelectedPlantId(null);
      setSelectedAccessionCol(null);
    },
    []
  );

  /**
   * Handle file selection
   */
  const handleFileChange = useCallback(
    (file: File | null) => {
      setError(null);
      setMessage(null);

      if (!file) return;

      // Validate file type
      const validTypes = [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
      ];
      const validExtensions = ['.xlsx', '.xls'];
      const hasValidExtension = validExtensions.some((ext) =>
        file.name.toLowerCase().endsWith(ext)
      );

      if (!validTypes.includes(file.type) && !hasValidExtension) {
        setError('Only Excel files (.xlsx, .xls) are accepted');
        return;
      }

      // Validate file size
      if (file.size > MAX_FILE_SIZE) {
        setError(
          'File size exceeds 15MB. Please split into smaller files and upload separately.'
        );
        return;
      }

      setLoading(true);
      setFileName(file.name);
      setUploadName(file.name);

      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const arrayBuffer = e.target?.result as ArrayBuffer;
          const workbook = XLSX.read(arrayBuffer, { type: 'array' });

          workbookRef.current = workbook;
          setSheetNames(workbook.SheetNames);

          // Select first sheet by default
          const defaultSheet = workbook.SheetNames[0];
          setSelectedSheet(defaultSheet);
          parseSheet(workbook, defaultSheet);
        } catch (err) {
          setError('Failed to parse Excel file. Please check the file format.');
          console.error('Excel parsing error:', err);
        } finally {
          setLoading(false);
        }
      };

      reader.onerror = () => {
        setError('Failed to read file');
        setLoading(false);
      };

      reader.readAsArrayBuffer(file);
    },
    [parseSheet]
  );

  /**
   * Handle sheet selection change
   */
  const handleSheetChange = useCallback(
    (sheetName: string) => {
      setSelectedSheet(sheetName);
      if (workbookRef.current) {
        parseSheet(workbookRef.current, sheetName);
      }
    },
    [parseSheet]
  );

  /**
   * Handle upload
   */
  const handleUpload = useCallback(async () => {
    if (isUploadDisabled || locked) return;

    setIsUploading(true);
    setMessage('Uploading...');
    setError(null);

    try {
      // The edited rows, without fully empty ones; the main process checks again.
      const mappings = rows
        .filter((r) => r.plant_barcode.trim() || r.accession_name.trim())
        .map((r) => ({
          plant_barcode: r.plant_barcode.trim(),
          accession_name: r.accession_name.trim(),
          row: r.row,
        }));

      const result =
        await window.electron.database.accessions.createWithMappings(
          { name: uploadName.trim() },
          mappings
        );

      if (result.success) {
        setUploaded(true);
        setMessage('Done uploading!');
        // Reset form after brief delay to show success message
        setTimeout(() => {
          resetForm();
          onUploadComplete();
        }, 1500);
      } else {
        setError(result.error || 'Upload failed');
      }
    } catch (err) {
      setError('Upload failed. Please try again.');
      console.error('Upload error:', err);
    } finally {
      setIsUploading(false);
    }
  }, [isUploadDisabled, locked, rows, uploadName, resetForm, onUploadComplete]);

  /** An edit in the preview; it changes only what is uploaded. */
  const handleEditCell = useCallback(
    (rowIndex: number, colIndex: number, value: string) => {
      setData((prev) =>
        prev.map((cells, i) => {
          if (i !== rowIndex) return cells;
          const next = [...cells];
          next[colIndex] = value;
          return next;
        })
      );
    },
    []
  );

  return (
    <div className="space-y-4">
      {/* Upload Zone */}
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
            onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
            className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-medium file:bg-lime-50 file:text-lime-700 hover:file:bg-lime-100 cursor-pointer"
          />
        </div>
      </div>

      {/* Loading State */}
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

      {/* Error Message */}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}

      {/* Success/Status Message */}
      {message && !error && (
        <div className="p-3 bg-green-50 border border-green-200 rounded-md">
          <p className="text-sm text-green-600">{message}</p>
        </div>
      )}

      {/* File Info and Controls */}
      {hasFile && !loading && columns.length > 0 && (
        <div className="space-y-4 p-4 border border-gray-200 rounded-lg bg-white">
          {/* File name: the name it's saved under, editable */}
          <label className="flex flex-wrap items-center gap-2 text-xs font-medium text-gray-700">
            File name:
            <input
              data-testid="upload-file-name"
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
              disabled={locked}
              className="w-full max-w-md min-w-0 flex-1 rounded-md border border-gray-300 px-2 py-1 text-sm font-normal"
            />
          </label>

          {/* Sheet Selector (only for multi-sheet files) */}
          {hasMultipleSheets && (
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-gray-700">
                Select Sheet:
              </label>
              <select
                data-testid="sheet-selector"
                value={selectedSheet || ''}
                onChange={(e) => handleSheetChange(e.target.value)}
                className="text-sm border border-gray-300 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-lime-500"
              >
                {sheetNames.map((sheet) => (
                  <option key={sheet} value={sheet}>
                    {sheet}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Column Mapping */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-gray-700">
                Select Plant ID (Barcode) Column:
              </label>
              <select
                data-testid="plant-id-selector"
                value={selectedPlantId || ''}
                onChange={(e) => setSelectedPlantId(e.target.value || null)}
                className="text-sm border border-gray-300 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-green-500"
              >
                <option value="">Select...</option>
                {columns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-gray-700">
                Select Accession Column:
              </label>
              <select
                data-testid="accession-selector"
                value={selectedAccessionCol || ''}
                onChange={(e) =>
                  setSelectedAccessionCol(e.target.value || null)
                }
                className="text-sm border border-gray-300 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-lime-500"
              >
                <option value="">Select...</option>
                {columns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {sameColumn && (
            <p className="text-sm text-red-600" role="alert">
              Choose different columns for the plant barcode and the accession.
            </p>
          )}

          <AccessionUploadPreview
            columns={columns}
            data={data}
            plantIdIndex={sameColumn ? -1 : plantIdIndex}
            accessionIndex={sameColumn ? -1 : accessionIndex}
            problems={problems}
            onEditCell={handleEditCell}
            disabled={locked}
          />

          {/* Upload Button */}
          <div className="flex items-center gap-4">
            <button
              data-testid="upload-button"
              onClick={handleUpload}
              disabled={isUploadDisabled || locked}
              title={
                problems.length > 0
                  ? 'Fix the problems listed above first'
                  : undefined
              }
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                isUploadDisabled || locked
                  ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                  : 'bg-lime-700 text-white hover:bg-lime-800'
              }`}
            >
              {isUploading ? 'Uploading...' : 'Upload Accession File'}
            </button>

            <button
              onClick={resetForm}
              className="px-4 py-2 rounded-md text-sm font-medium text-gray-600 hover:bg-gray-100 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
