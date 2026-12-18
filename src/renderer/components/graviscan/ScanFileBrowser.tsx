/**
 * Scan File Browser
 *
 * Shows the current scan session's images, SCAN_FILES_PAGE_SIZE per page,
 * newest first, with Previous and Next buttons. Clicking a file opens its
 * folder in the system file manager. Earlier sessions are viewed in Browse
 * Scans, which the panel links to.
 *
 * Nothing is listed until Start Scan creates a session folder. After that,
 * the shown page is loaded when the session folder changes (back to the first
 * page), when the page changes, when a scan completes, and every 2 s while a
 * scan is running. It is not reloaded while idle.
 */

import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useUploadStatus } from '../../contexts/UploadStatusContext';
import { SCAN_FILES_PAGE_SIZE } from '../../../types/graviscan';

interface ScanFile {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
  folder: string;
}

interface ScanFileBrowserProps {
  isScanning: boolean;
  /** Set of file paths that need manual QR review */
  needsReviewFiles?: Set<string>;
  /** Session directory to list files from (per-experiment folder) */
  sessionDir: string | null;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function ScanFileBrowser({
  isScanning,
  needsReviewFiles = new Set(),
  sessionDir,
}: ScanFileBrowserProps) {
  const { autoUploadStatus } = useUploadStatus();
  // Same rule as the sidebar (Layout.tsx): no leaving the page while a scan
  // or an automatic upload is in progress.
  const navLocked =
    isScanning ||
    autoUploadStatus === 'waiting' ||
    autoUploadStatus === 'uploading';
  const [files, setFiles] = useState<ScanFile[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(() => sessionDir !== null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sessionDirRef = useRef(sessionDir);
  sessionDirRef.current = sessionDir;
  const pageRef = useRef(0);
  const listedDirRef = useRef(sessionDir);
  // Only the newest request may update the list, so a slow reply for an old
  // page or session can't replace a newer one.
  const requestIdRef = useRef(0);

  // Always reads the latest session folder and page via refs, so event
  // listeners and the poll stay correct.
  const loadFiles = async () => {
    const dir = sessionDirRef.current;
    const requestId = ++requestIdRef.current;
    if (!dir) {
      // No session yet: nothing to show, and nothing to read.
      setFiles([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    try {
      const result = await window.electron.graviscan.listScanFiles(
        dir,
        pageRef.current
      );
      if (requestId !== requestIdRef.current) return;
      if (result.success) {
        setFiles(result.files);
        setTotal(result.total);
        // The main process returns the last page if the asked-for one is past
        // the end.
        pageRef.current = result.page;
        setPage(result.page);
      }
    } catch (err) {
      console.warn('[ScanFileBrowser] listScanFiles failed:', err);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  };

  const goToPage = (next: number) => {
    pageRef.current = next;
    setPage(next);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    loadFiles();
  };

  // Load when the session folder or scanning state changes; poll every 2 s
  // only while a scan is running. A new session starts on the first page.
  useEffect(() => {
    if (listedDirRef.current !== sessionDir) {
      listedDirRef.current = sessionDir;
      pageRef.current = 0;
      setPage(0);
    }
    loadFiles();
    if (!isScanning) return;
    const interval = setInterval(loadFiles, 2000);
    return () => clearInterval(interval);
  }, [isScanning, sessionDir]);

  // Refresh immediately when a scan completes — catches the case where
  // polling missed a file write (events fire before next interval tick).
  useEffect(() => {
    const cleanup = window.electron.graviscan.onScanComplete?.(() => {
      loadFiles();
    });
    return cleanup;
  }, []);

  const handleOpenFolder = async (filePath: string) => {
    await window.electron.graviscan.openFolder(filePath);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-gray-400 text-sm">
        Loading files...
      </div>
    );
  }

  const browseScansLink = (
    <Link
      to="/browse-scans"
      aria-disabled={navLocked}
      onClick={(e) => {
        if (navLocked) e.preventDefault();
      }}
      className={
        navLocked
          ? 'text-gray-400 cursor-not-allowed'
          : 'text-blue-600 hover:text-blue-800 hover:underline'
      }
    >
      See all scans in Browse Scans
    </Link>
  );

  if (total === 0 || files.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 h-full text-sm text-gray-400">
        <p>No scans in this session yet</p>
        <p className="text-xs">{browseScansLink}</p>
      </div>
    );
  }

  const lastPage = Math.max(0, Math.ceil(total / SCAN_FILES_PAGE_SIZE) - 1);
  const firstShown = page * SCAN_FILES_PAGE_SIZE + 1;
  const lastShown = page * SCAN_FILES_PAGE_SIZE + files.length;

  return (
    <div className="flex flex-col h-full">
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {files.map((file) => {
          const needsReview =
            needsReviewFiles.has(file.path) ||
            [...needsReviewFiles].some(
              (nf) =>
                nf.split('/').pop() === file.name ||
                nf.split('\\').pop() === file.name
            );

          return (
            <button
              key={file.path}
              onClick={() => handleOpenFolder(file.path)}
              className="w-full text-left px-3 py-2 border-b border-gray-100 flex items-center gap-2 transition-colors hover:bg-blue-50 cursor-pointer"
            >
              {/* File icon */}
              <div className="flex-shrink-0">
                <svg
                  className="w-4 h-4 text-green-500"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>

              {/* File info */}
              <div className="flex-1 min-w-0">
                <p className="text-xs text-blue-500 truncate">{file.folder}/</p>
                <p className="text-xs font-medium text-gray-800 truncate">
                  {file.name}
                </p>
                <p className="text-xs text-gray-400">
                  {formatFileSize(file.size)} · {formatTime(file.modifiedAt)}
                  {needsReview && (
                    <span className="ml-2 text-amber-600 font-medium">
                      Needs Review
                    </span>
                  )}
                </p>
              </div>

              {/* Open folder icon */}
              <svg
                className="w-3.5 h-3.5 text-gray-400 flex-shrink-0"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                />
              </svg>
            </button>
          );
        })}
      </div>
      <div className="flex-shrink-0 px-3 py-2 border-t border-gray-200 text-xs text-gray-500 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => goToPage(page - 1)}
            disabled={page === 0}
            className="px-2 py-0.5 rounded border border-gray-300 text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Previous
          </button>
          <span>
            Page {page + 1} of {lastPage + 1}
          </span>
          <button
            type="button"
            onClick={() => goToPage(page + 1)}
            disabled={page >= lastPage}
            className="px-2 py-0.5 rounded border border-gray-300 text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Next
          </button>
        </div>
        <p>
          Images {firstShown}–{lastShown} of {total.toLocaleString()} in this
          session
        </p>
        <p>{browseScansLink}</p>
      </div>
    </div>
  );
}
