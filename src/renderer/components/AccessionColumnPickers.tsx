/**
 * The upload form's sheet picker (only for files with several sheets) and its Plant ID
 * and Accession column pickers. All are locked while uploading and during
 * "Done uploading!".
 */

const SELECT_CLASS =
  'text-sm border border-gray-300 rounded-md px-2 py-1 focus:outline-none focus:ring-2';

interface AccessionColumnPickersProps {
  sheetNames: string[];
  selectedSheet: string | null;
  onSheet: (sheet: string) => void;
  columns: string[];
  plantId: string | null;
  onPlantId: (column: string | null) => void;
  accession: string | null;
  onAccession: (column: string | null) => void;
  disabled: boolean;
}

function ColumnPicker({
  label,
  testId,
  value,
  columns,
  onChange,
  disabled,
  ring,
}: {
  label: string;
  testId: string;
  value: string | null;
  columns: string[];
  onChange: (column: string | null) => void;
  disabled: boolean;
  ring: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <label className="text-xs font-medium text-gray-700">{label}</label>
      <select
        data-testid={testId}
        value={value || ''}
        onChange={(e) => onChange(e.target.value || null)}
        disabled={disabled}
        className={`${SELECT_CLASS} ${ring}`}
      >
        <option value="">Select...</option>
        {columns.map((col) => (
          <option key={col} value={col}>
            {col}
          </option>
        ))}
      </select>
    </div>
  );
}

export function AccessionColumnPickers({
  sheetNames,
  selectedSheet,
  onSheet,
  columns,
  plantId,
  onPlantId,
  accession,
  onAccession,
  disabled,
}: AccessionColumnPickersProps) {
  return (
    <>
      {sheetNames.length > 1 && (
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-gray-700">
            Select Sheet:
          </label>
          <select
            data-testid="sheet-selector"
            value={selectedSheet || ''}
            onChange={(e) => onSheet(e.target.value)}
            disabled={disabled}
            className={`${SELECT_CLASS} focus:ring-lime-500`}
          >
            {sheetNames.map((sheet) => (
              <option key={sheet} value={sheet}>
                {sheet}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <ColumnPicker
          label="Select Plant ID (Barcode) Column:"
          testId="plant-id-selector"
          value={plantId}
          columns={columns}
          onChange={onPlantId}
          disabled={disabled}
          ring="focus:ring-green-500"
        />
        <ColumnPicker
          label="Select Accession Column:"
          testId="accession-selector"
          value={accession}
          columns={columns}
          onChange={onAccession}
          disabled={disabled}
          ring="focus:ring-lime-500"
        />
      </div>
    </>
  );
}
