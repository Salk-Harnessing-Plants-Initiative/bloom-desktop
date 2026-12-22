/**
 * An opened accession file's plants. A plant's barcode and accession can be edited in
 * place until that barcode has a scan in an experiment using the file; scanned rows
 * are marked "Scanned" and locked, because their scans already saved the accession.
 * The main process enforces the lock and the upload rules; its refusal is shown here.
 */

import { useEffect, useRef, useState } from 'react';

export interface PlantMapping {
  id: string;
  plant_barcode: string;
  accession_name: string;
}

type Field = 'plant_barcode' | 'accession_name';

interface AccessionMappingsTableProps {
  accessionId: string;
  mappings: PlantMapping[];
  /** Called with the saved row after an edit. */
  onSaved: (mapping: PlantMapping) => void;
}

export function AccessionMappingsTable({
  accessionId,
  mappings,
  onSaved,
}: AccessionMappingsTableProps) {
  // Lowercase barcodes with scans; null until known (rows stay locked till then).
  const [scanned, setScanned] = useState<ReadonlySet<string> | null>(null);
  const [scanInfoError, setScanInfoError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; field: Field } | null>(
    null
  );
  const [draft, setDraft] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  // Set by Escape, so a blur as the input goes away doesn't save the draft.
  const cancelled = useRef(false);

  useEffect(() => {
    let current = true;
    (async () => {
      try {
        const result =
          await window.electron.database.accessions.scannedBarcodes(
            accessionId
          );
        if (!current) return;
        if (result.success && result.data) setScanned(new Set(result.data));
        else setScanInfoError(result.error || 'Unknown error');
      } catch (err) {
        if (current) {
          setScanInfoError(
            err instanceof Error ? err.message : 'Unknown error'
          );
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [accessionId]);

  const isScanned = (m: PlantMapping) =>
    scanned === null || scanned.has(m.plant_barcode.toLowerCase());

  const start = (m: PlantMapping, field: Field) => {
    if (isScanned(m)) return;
    setRefusal(null);
    cancelled.current = false;
    setEditing({ id: m.id, field });
    setDraft(m[field] ?? '');
  };

  const save = async () => {
    if (!editing || cancelled.current) return;
    const { id, field } = editing;
    setEditing(null);
    const before = mappings.find((m) => m.id === id);
    if (!before || (before[field] ?? '') === draft) return;
    try {
      const result = await window.electron.database.accessions.updateMapping(
        id,
        { [field]: draft }
      );
      if (result.success && result.data) onSaved(result.data);
      else setRefusal(result.error || 'The change could not be saved.');
    } catch (err) {
      setRefusal(
        `The change could not be saved (${err instanceof Error ? err.message : 'Unknown error'}).`
      );
    }
  };

  const cell = (m: PlantMapping, field: Field) =>
    editing?.id === m.id && editing.field === field ? (
      <input
        type="text"
        aria-label={field === 'plant_barcode' ? 'Plant barcode' : 'Accession'}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save();
          else if (e.key === 'Escape') {
            cancelled.current = true;
            setEditing(null);
          }
        }}
        onBlur={() => void save()}
        className="w-full px-1 py-0.5 border border-lime-400 rounded text-xs focus:outline-none focus:ring-1 focus:ring-lime-500"
        autoFocus
        onClick={(e) => e.stopPropagation()}
      />
    ) : (
      <span className={isScanned(m) ? '' : 'hover:text-lime-600'}>
        {m[field] || '—'}
      </span>
    );

  // Shown once it's known which rows are locked, so a click never lands on a row
  // that is about to lock or unlock.
  if (scanned === null && !scanInfoError) {
    return (
      <p className="text-xs text-gray-500">
        Checking which plants are scanned…
      </p>
    );
  }

  return (
    <div className="space-y-1">
      {scanInfoError && (
        <p className="text-xs text-amber-700" role="status">
          Couldn&apos;t check which plants are scanned ({scanInfoError}), so
          plants can&apos;t be edited right now.
        </p>
      )}
      <div className="max-h-48 overflow-y-auto border border-gray-200 rounded-md bg-white">
        <table data-testid="mappings-table" className="w-full text-xs">
          <thead className="bg-gray-100 sticky top-0">
            <tr>
              <th className="px-2 py-1 text-left font-medium text-gray-700">
                Plant Barcode
              </th>
              <th className="px-2 py-1 text-left font-medium text-gray-700">
                Accession
              </th>
              <th className="px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {mappings.map((m) => {
              const locked = isScanned(m);
              const editable = locked ? '' : 'cursor-pointer';
              return (
                <tr
                  key={m.id}
                  className="border-t border-gray-100 hover:bg-gray-50"
                >
                  <td
                    className={`px-2 py-1 ${editable}`}
                    onClick={() => start(m, 'plant_barcode')}
                  >
                    {cell(m, 'plant_barcode')}
                  </td>
                  <td
                    className={`px-2 py-1 ${editable}`}
                    onClick={() => start(m, 'accession_name')}
                  >
                    {cell(m, 'accession_name')}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {scanned?.has(m.plant_barcode.toLowerCase()) && (
                      <span
                        className="rounded bg-gray-200 px-1.5 py-0.5 text-[10px] text-gray-700"
                        title="This plant has been scanned, so its row can't be changed."
                      >
                        Scanned
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {refusal && (
        <p className="text-xs text-red-600" role="alert">
          {refusal}
        </p>
      )}
    </div>
  );
}
