import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AccessionList } from './components/AccessionList';
import { AccessionFileUpload } from './components/AccessionFileUpload';
import { useAccessionSearch } from './hooks/useAccessionSearch';
import { SearchIcon } from '../components/SearchIcon';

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

const BOX =
  'min-h-64 flex-1 border rounded-md bg-white p-4 flex items-center justify-center';

/** Each section sits in its own gray box. */
const SECTION = 'mr-10 rounded-lg border border-gray-300 bg-gray-100 p-4';

/** Newest uploaded first; files created at the same moment by name. */
function newestFirst(a: Accession, b: Accession): number {
  return (
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
    a.name.localeCompare(b.name)
  );
}

export function Accessions() {
  const [accessions, setAccessions] = useState<Accession[]>([]);
  // Kept between renders, so the upload form doesn't re-run its checks for nothing.
  const accessionNames = useMemo(
    () => accessions.map((a) => a.name),
    [accessions]
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // Linked experiments with scans open Browse Scans; the rest open Experiments.
  // Undefined until known; scanInfoError says why it never became known.
  const [scannedExperimentIds, setScannedExperimentIds] = useState<
    ReadonlySet<string> | undefined
  >(undefined);
  const [scanInfoError, setScanInfoError] = useState<string | null>(null);
  const {
    text,
    plantMatches,
    searchingPlants,
    error: plantSearchError,
  } = useAccessionSearch(search);
  // "?open=<id>": the file to open, when linked from the Experiments page.
  const [searchParams] = useSearchParams();
  const openId = searchParams.get('open');

  const fetchAccessions = async () => {
    try {
      setError(null);
      const result = await window.electron.database.accessions.list();

      if (!result.success) {
        setError(result.error || 'Failed to load accessions');
        return;
      }

      setAccessions([...(result.data as Accession[])].sort(newestFirst));
    } catch (err) {
      console.error('Error fetching accessions:', err);
      setError('An unexpected error occurred while loading accessions');
    } finally {
      setIsLoading(false);
    }
  };

  /** Which linked experiments have scans; a failure is logged and shown. */
  const loadScannedExperiments = async () => {
    let failure: string;
    try {
      const result = await window.electron.database.experiments.latestScans();
      if (result.success && result.data) {
        setScannedExperimentIds(
          new Set(result.data.map((s) => s.experiment_id))
        );
        return;
      }
      failure = result.error || 'Unknown error';
    } catch (err) {
      failure = err instanceof Error ? err.message : 'Unknown error';
    }
    console.error(
      '[Accessions] Could not load which experiments have scans:',
      failure
    );
    setScanInfoError(failure);
  };

  useEffect(() => {
    fetchAccessions();
    void loadScannedExperiments();
  }, []);

  // A file matches by its name here, or by its plants in the main process.
  const shown =
    text === ''
      ? accessions
      : accessions.filter(
          (a) =>
            a.name.toLowerCase().includes(text.toLowerCase()) ||
            plantMatches.has(a.id)
        );

  return (
    // The page fills the window: Upload keeps its height at the bottom and Browse
    // takes the rest, its list growing with the window and scrolling. The list keeps
    // a height of its own, so in a short window the page scrolls instead of the list
    // being squeezed to nothing under Upload.
    <div className="flex min-h-full flex-col p-6">
      <h1 className="text-2xl font-bold mb-6">Accessions</h1>

      <section
        className={`${SECTION} mb-6 flex flex-1 basis-0 flex-col`}
        data-testid="browse-section"
      >
        <div className="mb-1 flex flex-wrap items-center gap-3">
          <h2 className="text-xs font-bold">Browse Accession Files</h2>
          <div className="relative w-full max-w-md">
            <SearchIcon />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by file name, plant barcode or accession"
              aria-label="Search accession files"
              className="w-full rounded-md border border-gray-300 py-1.5 pl-9 pr-3 text-sm"
            />
          </div>
          {text !== '' && !isLoading && !error && (
            <span className="text-xs text-gray-600" data-testid="search-count">
              {shown.length} of {accessions.length} files
              {searchingPlants && ' · searching plants…'}
            </span>
          )}
        </div>
        <p className="mb-2 text-xs text-gray-600">
          You can edit your files here: rename a file, fix a plant&apos;s
          barcode or accession until it&apos;s scanned, or delete a file that
          has no scans yet.
        </p>

        {plantSearchError && (
          <p className="mb-2 text-sm text-amber-700" role="status">
            Plant barcodes and accessions couldn&apos;t be searched:{' '}
            {plantSearchError}. File names are still searched.
          </p>
        )}

        {scanInfoError && (
          <p className="mb-2 text-sm text-amber-700" role="status">
            Couldn&apos;t load which experiments have scans: {scanInfoError}.
            Linked experiments open the Experiments page.
          </p>
        )}

        {/* Linked from the Experiments page to a file that has since been deleted. */}
        {!isLoading &&
          !error &&
          openId &&
          !accessions.some((a) => a.id === openId) && (
            <p className="mb-2 text-sm text-amber-700" role="status">
              That accession file was not found. It may have been deleted.
            </p>
          )}

        {isLoading ? (
          <div className={BOX}>
            <p className="text-sm text-gray-500">Loading accessions...</p>
          </div>
        ) : error ? (
          <div className={`${BOX} border-red-300 bg-red-50`}>
            <p className="text-sm text-red-600">{error}</p>
          </div>
        ) : accessions.length === 0 ? (
          <div className={BOX}>
            <p className="text-sm text-gray-500">
              No accession files yet. Upload one below.
            </p>
          </div>
        ) : (
          // Stays mounted while searching, so an opened file stays open and a file
          // linked from Experiments isn't reopened on every pause in typing.
          <div
            className="min-h-48 flex-1 overflow-auto"
            data-testid="accession-files"
          >
            <AccessionList
              accessions={shown}
              onUpdate={fetchAccessions}
              openId={openId}
              matchingPlants={text === '' ? undefined : plantMatches}
              scannedExperimentIds={scannedExperimentIds}
              emptyText={
                searchingPlants
                  ? 'Searching plants…'
                  : 'No accession files match this search'
              }
            />
          </div>
        )}
      </section>

      <section className={SECTION} data-testid="upload-section">
        <h2 className="text-xs font-bold mb-3">Upload Accession File</h2>
        <AccessionFileUpload
          onUploadComplete={fetchAccessions}
          existingNames={accessionNames}
        />
      </section>
    </div>
  );
}
