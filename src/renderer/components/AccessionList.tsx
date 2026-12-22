import { useEffect, useRef, useState } from 'react';
import { AccessionLinkedExperiments } from './AccessionLinkedExperiments';
import {
  AccessionMappingsTable,
  type PlantMapping,
} from './AccessionMappingsTable';
import { isAccessionDeleteRefusal } from '../../utils/accession-delete-refusal';

interface Experiment {
  id: string;
  name: string;
}

interface Accession {
  id: string;
  name: string;
  createdAt: Date | string;
  experiments?: Experiment[];
}

interface AccessionListProps {
  accessions: Accession[];
  onUpdate: () => void;
  /** A file to open and scroll to, e.g. when linked from the Experiments page. */
  openId?: string | null;
  /** While searching: file id → how many of its plants match. */
  matchingPlants?: ReadonlyMap<string, number>;
  /**
   * Experiments with scans: their links open Browse Scans, others Experiments.
   * Undefined while unknown (loading, or failed to load).
   */
  scannedExperimentIds?: ReadonlySet<string>;
  /** Shown when `accessions` is empty, e.g. while a search finds nothing. */
  emptyText?: string;
}

export function AccessionList({
  accessions,
  onUpdate,
  openId,
  matchingPlants,
  scannedExperimentIds,
  emptyText = 'No accessions yet',
}: AccessionListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [mappings, setMappings] = useState<Record<string, PlantMapping[]>>({});
  const [mappingsLoading, setMappingsLoading] = useState<
    Record<string, boolean>
  >({});

  const handleExpand = async (accession: Accession, keepOpen = false) => {
    const newExpandedId =
      expandedId === accession.id && !keepOpen ? null : accession.id;
    setExpandedId(newExpandedId);

    // Fetch mappings when expanding
    if (newExpandedId && !mappings[accession.id]) {
      setMappingsLoading((prev) => ({ ...prev, [accession.id]: true }));
      let loaded: PlantMapping[] = [];
      try {
        const result = await window.electron.database.accessions.getMappings(
          accession.id
        );
        if (result.success && result.data) {
          loaded = result.data;
        } else {
          console.error('Failed to fetch mappings:', result.error);
        }
      } catch (error) {
        // The row shows no mappings rather than loading forever.
        console.error(
          'Failed to fetch mappings:',
          error instanceof Error ? error.message : 'Unknown error'
        );
      }
      setMappings((prev) => ({ ...prev, [accession.id]: loaded }));
      setMappingsLoading((prev) => ({ ...prev, [accession.id]: false }));
    }
  };

  // Opens the linked file once it's in the list, and scrolls it into view.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!openId || opened.current === openId) return;
    const accession = accessions.find((a) => a.id === openId);
    if (!accession) return;
    opened.current = openId;
    void handleExpand(accession, true);
    document
      .getElementById(`accession-${openId}`)
      ?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    // Runs once per linked file: `opened` stops a reload from closing it again.
  }, [openId, accessions]);

  const handleEditStart = (accession: Accession) => {
    setEditingId(accession.id);
    setEditName(accession.name);
  };

  const handleEditSave = async (id: string) => {
    if (!editName.trim()) return;

    const result = await window.electron.database.accessions.update(id, {
      name: editName.trim(),
    });

    if (result.success) {
      setEditingId(null);
      onUpdate(); // Refresh list
    } else {
      // eslint-disable-next-line no-alert
      alert(`Failed to update accession: ${result.error || 'Unknown error'}`);
    }
  };

  const handleEditCancel = () => {
    setEditingId(null);
    setEditName('');
  };

  const handleDelete = async (id: string, name: string) => {
    const linked = accessions.find((a) => a.id === id)?.experiments ?? [];
    const names = (list: typeof linked) => list.map((e) => e.name).join(', ');
    // A file whose experiments have scans stays; the main process refuses it too.
    const scanned = linked.filter((e) => scannedExperimentIds?.has(e.id));
    if (scanned.length > 0) {
      // eslint-disable-next-line no-alert
      alert(
        `"${name}" can't be deleted: ${names(scanned)} ${scanned.length === 1 ? 'has' : 'have'} scans that used it.`
      );
      return;
    }
    // Without scan info, say who uses it, not that they'd be left without a file.
    const usedBy =
      linked.length === 0
        ? ''
        : scannedExperimentIds
          ? `\n\n${names(linked)} will be left without an accession file.`
          : `\n\nIt is used by ${names(linked)}.`;
    // eslint-disable-next-line no-restricted-globals
    const confirmed = confirm(`Delete accession "${name}"?${usedBy}`);
    if (!confirmed) return;

    const result = await window.electron.database.accessions.delete(id);
    if (result.success) {
      onUpdate(); // Refresh list
    } else if (isAccessionDeleteRefusal(result.error)) {
      // eslint-disable-next-line no-alert
      alert(result.error);
    } else {
      // eslint-disable-next-line no-alert
      alert(`Failed to delete accession: ${result.error || 'Unknown error'}`);
    }
  };

  if (accessions.length === 0) {
    return <div className="text-sm text-gray-500 italic">{emptyText}</div>;
  }

  return (
    <div className="space-y-2">
      {accessions.map((accession) => (
        <div
          key={accession.id}
          id={`accession-${accession.id}`}
          data-testid="accession-item"
          className="border border-gray-300 rounded-md bg-white"
        >
          {/* Collapsed view */}
          <button
            onClick={() => handleExpand(accession)}
            className="w-full text-left p-3 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-lime-500"
          >
            <div className="flex justify-between items-center">
              <div>
                <div className="font-medium text-sm">{accession.name}</div>
                <div className="text-xs text-gray-500">
                  Created: {new Date(accession.createdAt).toLocaleDateString()}
                </div>
                {matchingPlants?.has(accession.id) && (
                  <div
                    className="text-xs text-lime-800"
                    data-testid={`plant-matches-${accession.id}`}
                  >
                    {matchingPlants.get(accession.id) === 1
                      ? '1 plant matches'
                      : `${matchingPlants.get(accession.id)} plants match`}
                  </div>
                )}
              </div>
              <div className="text-gray-400">
                {expandedId === accession.id ? '▼' : '▶'}
              </div>
            </div>
          </button>

          {/* Expanded view */}
          {expandedId === accession.id && (
            <div className="p-3 border-t border-gray-200 bg-gray-50 space-y-3">
              {/* Edit mode */}
              {editingId === accession.id ? (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        handleEditSave(accession.id);
                      } else if (e.key === 'Escape') {
                        handleEditCancel();
                      }
                    }}
                    className="w-full p-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-lime-500"
                    autoFocus
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleEditSave(accession.id)}
                      className="px-3 py-1 bg-lime-700 text-white text-xs rounded-md hover:bg-lime-800"
                    >
                      Save
                    </button>
                    <button
                      onClick={handleEditCancel}
                      className="px-3 py-1 bg-gray-200 text-gray-700 text-xs rounded-md hover:bg-gray-300"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <AccessionLinkedExperiments
                    experiments={accession.experiments}
                    scannedExperimentIds={scannedExperimentIds}
                  />

                  {/* Mapping count */}
                  <div className="text-sm text-gray-600">
                    {mappingsLoading[accession.id]
                      ? 'Loading mappings...'
                      : mappings[accession.id]
                        ? `${mappings[accession.id].length} plant mappings`
                        : '0 plant mappings'}
                  </div>

                  {/* Mappings table */}
                  {mappings[accession.id] &&
                    mappings[accession.id].length > 0 && (
                      <AccessionMappingsTable
                        accessionId={accession.id}
                        mappings={mappings[accession.id]}
                        onSaved={(saved) =>
                          setMappings((prev) => ({
                            ...prev,
                            [accession.id]: prev[accession.id].map((m) =>
                              m.id === saved.id ? saved : m
                            ),
                          }))
                        }
                      />
                    )}

                  {/* Action buttons */}
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleEditStart(accession)}
                      className="px-3 py-1 bg-gray-200 text-gray-700 text-xs rounded-md hover:bg-gray-300 focus:outline-none focus:ring-2 focus:ring-lime-500"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => handleDelete(accession.id, accession.name)}
                      className="px-3 py-1 bg-red-100 text-red-700 text-xs rounded-md hover:bg-red-200 focus:outline-none focus:ring-2 focus:ring-red-500"
                    >
                      Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
