/**
 * Owner-facing messages for workspace operations, written as
 * "what happened / why / what to do" in plain English (PRD §14.1).
 * They never include stack traces, file paths or financial values.
 */
import type { OpenFailureReason, SaveFailureReason } from "../storage/file-gateway";
import type { WorkspaceFormatProblem } from "../crypto/workspace-cipher";

export const SAVE_FAILURE_MESSAGES: Record<SaveFailureReason, string> = {
  cancelled: "Save cancelled. Nothing was saved, and your changes are still here.",
  "permission-denied":
    "The app wasn't allowed to write to that file. Your changes are still here. Use “Save to a new file” to choose another place.",
  "no-space": "There isn't enough disk space to save. Your changes are still here. Free up some space or save to another drive.",
  "file-missing": "The workspace file has been moved or deleted. Your changes are still here. Use “Save to a new file”.",
  "file-changed":
    "The workspace file was changed outside this app after you opened it. To avoid overwriting those changes, save to a new file.",
  "file-in-use": "Another program is using the workspace file. Close it and try again, or save to a new file.",
  "readback-mismatch":
    "The file on disk didn't match what was written, so this save can't be trusted. Your changes are still here. Try again or save to a new file.",
  "not-supported": "This browser can't save directly to a file. Use “Save updated copy” to download it instead.",
  "write-failed": "Saving failed unexpectedly. Your changes are still here. Try again or save to a new file.",
};

export const OPEN_FAILURE_MESSAGES: Record<OpenFailureReason, string> = {
  cancelled: "No file was opened.",
  "too-large": "That file is too large to be a workspace, so it wasn't opened.",
  unreadable: "The file couldn't be read. Check it isn't open in another program, then try again.",
  "not-supported": "This browser can't open files here.",
};

export const FORMAT_MESSAGES: Record<WorkspaceFormatProblem, string> = {
  "too-large": "That file is too large to be a workspace, so it wasn't opened.",
  truncated: "The file is incomplete or damaged, so it can't be opened. Try a backup copy.",
  "not-a-workspace": "This isn't a Household Finance workspace file. Choose a file ending in .hfw.",
  "unsupported-version": "This workspace was saved by a different version of the app that this version can't read.",
  "unsafe-parameters": "The file's security settings are outside the allowed range, so it wasn't opened.",
};

export const WRONG_PASSPHRASE_MESSAGE =
  "That passphrase didn't unlock the file. Check it and try again. If it still fails, the file may have been damaged or changed.";

export const WRONG_UNLOCK_MESSAGE = "That passphrase is not correct. Check it and try again.";

export const INVALID_CONTENT_MESSAGE =
  "The file unlocked, but its contents aren't valid, so it wasn't opened. Your current workspace is unchanged. Try a backup copy.";

export const NEWER_VERSION_MESSAGE =
  "This workspace was saved by a newer version of the app. Open it with that version, or update this app.";

export const PASSPHRASE_MISMATCH_MESSAGE = "The two passphrases don't match. Type the same passphrase in both boxes.";

export const BUSY_MESSAGE = "Please wait for the current action to finish.";
