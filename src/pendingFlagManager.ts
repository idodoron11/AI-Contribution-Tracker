import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

const FLAG_FILE_NAME = 'AI_IMPACT_PENDING';

/**
 * Manages the lifecycle of the AI_IMPACT_PENDING flag files that communicate
 * detected AI activity to the git commit-msg hook.
 *
 * Responsibilities:
 *  - Writing / consolidating flag content when AI activity is detected
 *  - Reverting agentic-only flags on editing-session discard
 *  - Deleting all pending flags on extension deactivation / uninstall
 */
export class PendingFlagManager implements vscode.Disposable {
    private readonly _reposWithPendingFlags = new Set<string>();

    constructor(private readonly logger: vscode.OutputChannel) {}

    /**
     * Write or update the AI_IMPACT_PENDING flag for a repository.
     * Consolidates inline and agentic markers when both are present.
     */
    write(repoPath: string, marker: string, isAgentic: boolean): void {
        const gitDir = path.join(repoPath, '.git');
        if (!fs.existsSync(gitDir)) {
            return;
        }

        const flagFile = path.join(gitDir, FLAG_FILE_NAME);
        let finalMarker = marker;

        if (fs.existsSync(flagFile)) {
            const existingMarker = fs.readFileSync(flagFile, 'utf8').trim();

            const existingConfidenceMatch = existingMarker.match(/(\d+)%\s*confidence/);
            const existingConfidence = existingConfidenceMatch ? parseInt(existingConfidenceMatch[1], 10) : 0;

            const newConfidenceMatch = marker.match(/(\d+)%\s*confidence/);
            const newConfidence = newConfidenceMatch ? parseInt(newConfidenceMatch[1], 10) : 0;

            const existingIsCombined = existingMarker.includes('Inline + Agentic');
            const existingIsAgentic = existingMarker.includes('Agentic');
            const existingIsInline = existingMarker.includes('Impacted by AI') && !existingIsAgentic;

            if (existingIsCombined) {
                finalMarker = existingMarker;
            } else if (existingIsInline && isAgentic) {
                finalMarker = 'Impacted by AI (Inline + Agentic)';
            } else if (existingIsAgentic && !isAgentic) {
                finalMarker = 'Impacted by AI (Inline + Agentic)';
            } else if (existingIsAgentic && isAgentic) {
                if (existingConfidence >= newConfidence) {
                    finalMarker = existingMarker;
                    this.logger.appendLine(`[FlagManager] Keeping higher confidence: ${existingConfidence}% >= ${newConfidence}%`);
                } else {
                    this.logger.appendLine(`[FlagManager] Updating to higher confidence: ${newConfidence}% > ${existingConfidence}%`);
                }
            }
        }

        fs.writeFileSync(flagFile, finalMarker);
        this._reposWithPendingFlags.add(repoPath);
        this.logger.appendLine(`[FlagManager] Flag set: ${finalMarker}`);
    }

    /**
     * Revert agentic flags on editing-session discard.
     *  - Combined (Inline + Agentic) → reverted to inline-only
     *  - Pure agentic → deleted
     *  - Inline-only → untouched
     */
    revertAgenticFlags(): void {
        for (const repoPath of [...this._reposWithPendingFlags]) {
            const flagFile = path.join(repoPath, '.git', FLAG_FILE_NAME);

            if (!fs.existsSync(flagFile)) {
                this._reposWithPendingFlags.delete(repoPath);
                continue;
            }

            const content = fs.readFileSync(flagFile, 'utf8');

            if (content.includes('Inline + Agentic')) {
                fs.writeFileSync(flagFile, 'Impacted by AI');
                this.logger.appendLine(`[FlagManager] Reverted flag to inline-only: ${repoPath}`);
            } else if (content.includes('Agentic')) {
                fs.unlinkSync(flagFile);
                this._reposWithPendingFlags.delete(repoPath);
                this.logger.appendLine(`[FlagManager] Cleared agentic flag: ${repoPath}`);
            }
        }
    }

    /**
     * Delete all pending flag files.
     * Called automatically on extension deactivation / uninstall via context.subscriptions.
     */
    dispose(): void {
        for (const repoPath of this._reposWithPendingFlags) {
            const flagFile = path.join(repoPath, '.git', FLAG_FILE_NAME);
            if (fs.existsSync(flagFile)) {
                try {
                    fs.unlinkSync(flagFile);
                    this.logger.appendLine(`[FlagManager] Cleaned up flag on dispose: ${repoPath}`);
                } catch (error) {
                    this.logger.appendLine(`[FlagManager] Failed to clean up flag in ${repoPath}: ${error}`);
                }
            }
        }
        this._reposWithPendingFlags.clear();
    }
}
