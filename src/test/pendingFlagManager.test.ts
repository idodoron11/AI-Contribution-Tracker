import * as assert from 'assert';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { PendingFlagManager } from '../pendingFlagManager';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

class SilentLogger implements vscode.OutputChannel {
    name = 'SilentLogger';
    lines: string[] = [];
    append(value: string): void { this.lines.push(value); }
    appendLine(value: string): void { this.lines.push(value); }
    replace(): void {}
    clear(): void { this.lines = []; }
    show(): void {}
    hide(): void {}
    dispose(): void {}
}

const tempDirs: string[] = [];

function createTempGitDir(): { repoRoot: string; gitDir: string } {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flag-manager-test-'));
    tempDirs.push(repoRoot);
    const gitDir = path.join(repoRoot, '.git');
    fs.mkdirSync(gitDir, { recursive: true });
    return { repoRoot, gitDir };
}

function flagFilePath(repoRoot: string): string {
    return path.join(repoRoot, '.git', 'AI_IMPACT_PENDING');
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

suite('PendingFlagManager', function () {
    this.timeout(5000);

    let logger: SilentLogger;
    let manager: PendingFlagManager;

    setup(() => {
        logger = new SilentLogger();
        manager = new PendingFlagManager(logger);
    });

    teardown(() => {
        manager.dispose();
        for (const dir of tempDirs.splice(0)) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    // -----------------------------------------------------------------------

    test('write creates flag file with the given marker', () => {
        const { repoRoot } = createTempGitDir();

        manager.write(repoRoot, 'Impacted by AI', false);

        assert.ok(fs.existsSync(flagFilePath(repoRoot)), 'Flag file should be created');
        assert.strictEqual(fs.readFileSync(flagFilePath(repoRoot), 'utf8'), 'Impacted by AI');
    });

    // -----------------------------------------------------------------------

    test('write does nothing when .git directory does not exist', () => {
        const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flag-manager-test-'));
        tempDirs.push(repoRoot);
        // No .git directory

        assert.doesNotThrow(() => manager.write(repoRoot, 'Impacted by AI', false));
        assert.ok(!fs.existsSync(flagFilePath(repoRoot)));
    });

    // -----------------------------------------------------------------------

    test('write consolidates inline then agentic into combined marker', () => {
        const { repoRoot } = createTempGitDir();

        manager.write(repoRoot, 'Impacted by AI', false);
        manager.write(repoRoot, 'Impacted by AI (Agentic)', true);

        assert.strictEqual(
            fs.readFileSync(flagFilePath(repoRoot), 'utf8'),
            'Impacted by AI (Inline + Agentic)'
        );
    });

    // -----------------------------------------------------------------------

    test('write consolidates agentic then inline into combined marker', () => {
        const { repoRoot } = createTempGitDir();

        manager.write(repoRoot, 'Impacted by AI (Agentic)', true);
        manager.write(repoRoot, 'Impacted by AI', false);

        assert.strictEqual(
            fs.readFileSync(flagFilePath(repoRoot), 'utf8'),
            'Impacted by AI (Inline + Agentic)'
        );
    });

    // -----------------------------------------------------------------------

    test('write keeps the higher confidence when both are agentic and existing wins', () => {
        const { repoRoot } = createTempGitDir();

        manager.write(repoRoot, 'Impacted by AI (Agentic, 80% confidence)', true);
        manager.write(repoRoot, 'Impacted by AI (Agentic, 60% confidence)', true);

        assert.strictEqual(
            fs.readFileSync(flagFilePath(repoRoot), 'utf8'),
            'Impacted by AI (Agentic, 80% confidence)'
        );
    });

    // -----------------------------------------------------------------------

    test('write updates to higher confidence when new score is greater', () => {
        const { repoRoot } = createTempGitDir();

        manager.write(repoRoot, 'Impacted by AI (Agentic, 60% confidence)', true);
        manager.write(repoRoot, 'Impacted by AI (Agentic, 85% confidence)', true);

        assert.strictEqual(
            fs.readFileSync(flagFilePath(repoRoot), 'utf8'),
            'Impacted by AI (Agentic, 85% confidence)'
        );
    });

    // -----------------------------------------------------------------------

    test('write leaves an existing combined marker unchanged', () => {
        const { repoRoot } = createTempGitDir();
        fs.writeFileSync(flagFilePath(repoRoot), 'Impacted by AI (Inline + Agentic)');

        manager.write(repoRoot, 'Impacted by AI (Agentic, 90% confidence)', true);

        assert.strictEqual(
            fs.readFileSync(flagFilePath(repoRoot), 'utf8'),
            'Impacted by AI (Inline + Agentic)'
        );
    });

    // -----------------------------------------------------------------------

    test('revertAgenticFlags reverts combined marker to inline-only', () => {
        const { repoRoot } = createTempGitDir();
        manager.write(repoRoot, 'Impacted by AI', false);
        manager.write(repoRoot, 'Impacted by AI (Agentic)', true);
        assert.strictEqual(fs.readFileSync(flagFilePath(repoRoot), 'utf8'), 'Impacted by AI (Inline + Agentic)');

        manager.revertAgenticFlags();

        assert.ok(fs.existsSync(flagFilePath(repoRoot)), 'Flag file should still exist after revert');
        assert.strictEqual(fs.readFileSync(flagFilePath(repoRoot), 'utf8'), 'Impacted by AI');
    });

    // -----------------------------------------------------------------------

    test('revertAgenticFlags deletes a pure agentic flag', () => {
        const { repoRoot } = createTempGitDir();
        manager.write(repoRoot, 'Impacted by AI (Agentic)', true);

        manager.revertAgenticFlags();

        assert.ok(!fs.existsSync(flagFilePath(repoRoot)), 'Flag file should be deleted for pure agentic');
    });

    // -----------------------------------------------------------------------

    test('revertAgenticFlags leaves an inline-only flag untouched', () => {
        const { repoRoot } = createTempGitDir();
        manager.write(repoRoot, 'Impacted by AI', false);

        manager.revertAgenticFlags();

        assert.ok(fs.existsSync(flagFilePath(repoRoot)), 'Inline-only flag should not be removed');
        assert.strictEqual(fs.readFileSync(flagFilePath(repoRoot), 'utf8'), 'Impacted by AI');
    });

    // -----------------------------------------------------------------------

    test('dispose deletes all pending flag files', () => {
        const repo1 = createTempGitDir();
        const repo2 = createTempGitDir();

        manager.write(repo1.repoRoot, 'Impacted by AI', false);
        manager.write(repo2.repoRoot, 'Impacted by AI (Agentic)', true);

        manager.dispose();

        assert.ok(!fs.existsSync(flagFilePath(repo1.repoRoot)), 'Flag in repo1 should be deleted on dispose');
        assert.ok(!fs.existsSync(flagFilePath(repo2.repoRoot)), 'Flag in repo2 should be deleted on dispose');
    });

    // -----------------------------------------------------------------------

    test('dispose is a no-op when flags were already consumed by hook', () => {
        const { repoRoot } = createTempGitDir();
        manager.write(repoRoot, 'Impacted by AI', false);

        // Simulate hook consuming the flag
        fs.unlinkSync(flagFilePath(repoRoot));

        assert.doesNotThrow(() => manager.dispose());
        assert.ok(!fs.existsSync(flagFilePath(repoRoot)));
    });

    // -----------------------------------------------------------------------

    test('dispose can be called multiple times without error', () => {
        const { repoRoot } = createTempGitDir();
        manager.write(repoRoot, 'Impacted by AI', false);

        assert.doesNotThrow(() => {
            manager.dispose();
            manager.dispose();
        });
    });
});
