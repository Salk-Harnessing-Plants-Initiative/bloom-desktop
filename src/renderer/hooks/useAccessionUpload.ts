/**
 * Saving an accession file from the upload form: "Uploading...", then "Done
 * uploading!" for a short pause, then `onSaved` (which resets the form and refreshes
 * the list). The form is locked from the click until then. A refused or failed save
 * shows its error and unlocks the form. Leaving the page, while saving or during the
 * pause, refreshes nothing afterwards.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  uploadableMappings,
  type AccessionUploadRow,
} from '../../utils/accession-file-rules';

/** How long "Done uploading!" stays before the form resets. */
export const SUCCESS_PAUSE_MS = 1500;

interface UseAccessionUploadOptions {
  rows: AccessionUploadRow[];
  uploadName: string;
  /** False while the form has problems or no columns chosen. */
  canUpload: boolean;
  setError: (error: string | null) => void;
  setMessage: (message: string | null) => void;
  /** After the pause: reset the form and refresh the list. */
  onSaved: () => void;
}

export function useAccessionUpload({
  rows,
  uploadName,
  canUpload,
  setError,
  setMessage,
  onSaved,
}: UseAccessionUploadOptions) {
  const [isUploading, setIsUploading] = useState(false);
  // Set once the file is saved, until the form resets: a second click in that pause
  // would be refused as a duplicate name and hide "Done uploading!".
  const [uploaded, setUploaded] = useState(false);
  const locked = isUploading || uploaded;

  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (successTimer.current) clearTimeout(successTimer.current);
    };
  }, []);

  /** Clears the upload state and any pending reset. */
  const resetUpload = useCallback(() => {
    if (successTimer.current) clearTimeout(successTimer.current);
    successTimer.current = null;
    setIsUploading(false);
    setUploaded(false);
  }, []);

  const upload = useCallback(async () => {
    if (!canUpload || locked) return;
    setIsUploading(true);
    setMessage('Uploading...');
    setError(null);

    const fail = (error: string) => {
      setMessage(null);
      setError(error);
    };
    try {
      // The edited rows, trimmed; the main process checks them again.
      const result =
        await window.electron.database.accessions.createWithMappings(
          { name: uploadName.trim() },
          uploadableMappings(rows)
        );
      if (!mounted.current) return;
      if (result.success) {
        setUploaded(true);
        setMessage('Done uploading!');
        successTimer.current = setTimeout(() => {
          successTimer.current = null;
          setUploaded(false);
          onSaved();
        }, SUCCESS_PAUSE_MS);
      } else {
        fail(result.error || 'Upload failed');
      }
    } catch (err) {
      console.error('[AccessionUpload] Upload error:', err);
      if (mounted.current) fail('Upload failed. Please try again.');
    } finally {
      if (mounted.current) setIsUploading(false);
    }
  }, [canUpload, locked, rows, uploadName, setError, setMessage, onSaved]);

  return { isUploading, locked, upload, resetUpload };
}
