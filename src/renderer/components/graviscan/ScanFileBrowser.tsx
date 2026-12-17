/**
 * Scan File Browser
 *
 * Shows the current scan session's newest files (at most SCAN_FILES_LIMIT).
 * Clicking a file opens its folder in the system file manager. Older scans
 * are viewed in Browse Scans, which the panel links to.
 *
 * Nothing is listed until Start Scan creates a session folder. After that,
 * the list is loaded when the session folder changes and when a scan
 * completes, and every 2 s while a scan is running. It is not reloaded while
 * idle.
 */

import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useUploadStatus } from '../../contexts/UploadStatusContext';
import { SCAN_FILES_LIMIT } from '../../../types/graviscan';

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
  const [loading, setLoading] = useState(() => sessionDir !== null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevFileCount = useRef(0);
  const sessionDirRef = useRef(sessionDir);
  sessionDirRef.current = sessionDir;

  // Always reads the latest sessionDir via ref so event listeners stay correct
  const loadFiles = async () => {
    const dir = sessionDirRef.current;
    if (!dir) {
      // No session yet: nothing to show, and nothing to read.
      setFiles([]);
      setLoading(false);
      return;
    }
    try {
      const result = await window.electron.graviscan.listScanFiles(dir);
      if (result.success) {
        setFiles(result.files);

        // Auto-scroll to top when new files appear
        if (result.files.length > prevFileCount.current && scrollRef.current) {
          scrollRef.current.scrollTop = 0;
        }
        prevFileCount.current = result.files.length;
      }
    } catch (err) {
      console.warn('[ScanFileBrowser] listScanFiles failed:', err);
    } finally {
      setLoading(false);
    }
  };

  // Load when the session folder or scanning state changes; poll every 2 s
  // only while a scan is running.
  useEffect(() => {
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

  if (files.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 h-full text-sm text-gray-400">
        <p>No scans in this session yet</p>
        <p className="text-xs">{browseScansLink}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {files.slice(0, SCAN_FILES_LIMIT).map((file) => {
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
      <div className="flex-shrink-0 px-3 py-2 border-t border-gray-200 text-xs text-gray-500">
        <p>Showing the latest {SCAN_FILES_LIMIT} files</p>
        {browseScansLink}
      </div>
    </div>
  );
}
