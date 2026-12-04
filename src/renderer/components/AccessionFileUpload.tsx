/**
 * The accession file upload form: choose an Excel file, its sheet and the Plant ID and
 * Accession columns, then fix any problems in the preview (pages of 100 rows, editable,
 * rows deletable) before Upload sends the edited rows. Reading the file is in
 * `utils/accession-workbook.ts`, saving it in `hooks/useAccessionUpload.ts`.
 */

import { useState, useRef, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { AccessionColumnPickers } from './AccessionColumnPickers';
import { AccessionUploadPreview } from './AccessionUploadPreview';
import { AccessionUploadZone } from './AccessionUploadZone';
import { useAccessionUpload } from '../hooks/useAccessionUpload';
import {
  excelFileProblem,
  readSheet,
  readWorkbook,
  withCellEdited,
} from '../utils/accession-workbook';
import type { SheetRow } from '../../types/accession-upload';
import {
  fileNameProblem,
  rowProblems,
  type AccessionUploadRow,
} from '../../utils/accession-file-rules';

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
  const [message, setMessage] = useState<string | null>(null);

  // Workbook state
  const workbookRef = useRef<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string | null>(null);

  // Column state
  const [columns, setColumns] = useState<string[]>([]);
  const [data, setData] = useState<SheetRow[]>([]);
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [selectedAccessionCol, setSelectedAccessionCol] = useState<
    string | null
  >(null);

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
        ? data.map(({ row, cells }) => ({
            row,
            plant_barcode: cells[plantIdIndex] ?? '',
            accession_name: cells[accessionIndex] ?? '',
          }))
        : [],
    [columnsChosen, data, plantIdIndex, accessionIndex]
  );
  // Checked apart, so typing in the file name doesn't check every row again.
  const nameProblem = useMemo(
    () => fileNameProblem(uploadName, existingNames),
    [uploadName, existingNames]
  );
  const rowProblemList = useMemo(() => rowProblems(rows), [rows]);
  const problems = useMemo(
    () =>
      columnsChosen
        ? [...(nameProblem ? [nameProblem] : []), ...rowProblemList]
        : [],
    [columnsChosen, nameProblem, rowProblemList]
  );

  const isUploadDisabled = !columnsChosen || problems.length > 0;
  const hasFile = fileName !== null;

  /** Clears the file and everything read from it. */
  const clearFile = useCallback(() => {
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
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const handleSaved = useCallback(() => {
    clearFile();
    onUploadComplete();
  }, [clearFile, onUploadComplete]);

  const { isUploading, locked, upload, resetUpload } = useAccessionUpload({
    rows,
    uploadName,
    canUpload: !isUploadDisabled,
    setError,
    setMessage,
    onSaved: handleSaved,
  });

  /** Cancel: start again, with no message left from a refused upload. */
  const handleCancel = useCallback(() => {
    resetUpload();
    clearFile();
    setMessage(null);
  }, [resetUpload, clearFile]);

  /** Shows a sheet's columns and rows, with no columns chosen yet. */
  const showSheet = useCallback(
    (workbook: XLSX.WorkBook, sheetName: string) => {
      const sheet = readSheet(workbook, sheetName);
      setColumns(sheet.columns);
      setData(sheet.data);
      setSelectedPlantId(null);
      setSelectedAccessionCol(null);
    },
    []
  );

  const handleFileChange = useCallback(
    async (file: File | null) => {
      setError(null);
      setMessage(null);
      if (!file) return;
      const problem = excelFileProblem(file);
      if (problem) {
        setError(problem);
        return;
      }

      setLoading(true);
      setFileName(file.name);
      setUploadName(file.name);
      const read = await readWorkbook(file);
      setLoading(false);
      if ('error' in read) {
        setError(read.error);
        return;
      }
      workbookRef.current = read.workbook;
      setSheetNames(read.workbook.SheetNames);
      // Show the first sheet
      const firstSheet = read.workbook.SheetNames[0];
      setSelectedSheet(firstSheet);
      showSheet(read.workbook, firstSheet);
    },
    [showSheet]
  );

  const handleSheetChange = useCallback(
    (sheetName: string) => {
      setSelectedSheet(sheetName);
      if (workbookRef.current) showSheet(workbookRef.current, sheetName);
    },
    [showSheet]
  );

  /** An edit in the preview; it changes only what is uploaded. */
  const handleEditCell = useCallback(
    (row: number, colIndex: number, value: string) =>
      setData((prev) => withCellEdited(prev, row, colIndex, value)),
    []
  );

  /** Rows deleted in the preview are left out of the upload; the file is unchanged. */
  const handleDeleteRows = useCallback((rowsToDelete: number[]) => {
    const gone = new Set(rowsToDelete);
    setData((prev) => prev.filter((r) => !gone.has(r.row)));
  }, []);

  return (
    <div className="space-y-4">
      <AccessionUploadZone
        fileInputRef={fileInputRef}
        onFile={handleFileChange}
        disabled={locked}
        loading={loading}
        error={error}
        message={message}
      />

      {/* File Info and Controls */}
      {hasFile && !loading && sheetNames.length > 0 && (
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

          <AccessionColumnPickers
            sheetNames={sheetNames}
            selectedSheet={selectedSheet}
            onSheet={handleSheetChange}
            columns={columns}
            plantId={selectedPlantId}
            onPlantId={setSelectedPlantId}
            accession={selectedAccessionCol}
            onAccession={setSelectedAccessionCol}
            disabled={locked}
          />

          {sameColumn && (
            <p className="text-sm text-red-600" role="alert">
              Choose different columns for the plant barcode and the accession.
            </p>
          )}

          {columns.length === 0 ? (
            <p className="text-sm text-red-600" role="alert">
              No column headers found in this sheet
            </p>
          ) : (
            <AccessionUploadPreview
              // A new file, sheet or column starts again on page 1.
              key={`${fileName}|${selectedSheet}|${plantIdIndex}|${accessionIndex}`}
              columns={columns}
              data={data}
              plantIdIndex={sameColumn ? -1 : plantIdIndex}
              accessionIndex={sameColumn ? -1 : accessionIndex}
              problems={problems}
              onEditCell={handleEditCell}
              onDeleteRows={handleDeleteRows}
              disabled={locked}
            />
          )}

          {/* Upload Button */}
          <div className="flex items-center gap-4">
            <button
              data-testid="upload-button"
              onClick={upload}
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

            {/* Locked while saving and during "Done uploading!": resetting then would
                cancel the timer that refreshes the list (#520). */}
            <button
              onClick={handleCancel}
              disabled={locked}
              className="px-4 py-2 rounded-md text-sm font-medium text-gray-600 enabled:hover:bg-gray-100 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
