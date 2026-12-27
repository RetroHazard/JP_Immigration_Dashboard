// @vitest-environment node
// Oxlint's JS plugin support is alpha, and a plugin rule that stops firing looks
// exactly like clean code. This lints one known-bad and one known-good component
// with the real config.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');

const BAD = `import { z } from './z';
import { useState } from 'react';
export const Bad = () => {
  const [open] = useState(false);
  return <div aria-label="Hardcoded label">{open ? null : null}Hardcoded text</div>;
};
`;

const GOOD = `import { useLocale } from '../i18n/LocaleContext';

export const Good = () => {
  const { t } = useLocale();
  return (
    <div className="p-4" aria-label={t('a')}>
      <b>{t('b')}</b>{' '}
      · {t('c')}
    </div>
  );
};
`;

describe('oxlint config', () => {
  let dir;

  // A scratch project, so the config's src/components override applies.
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'oxlint-config-'));
    mkdirSync(join(dir, 'src/components'), { recursive: true });
    copyFileSync(join(ROOT, '.oxlintrc.json'), join(dir, '.oxlintrc.json'));
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    symlinkSync(join(ROOT, 'scripts'), join(dir, 'scripts'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const lint = (source) => {
    const file = 'src/components/Fixture.tsx';
    writeFileSync(join(dir, file), source);
    const bin = join(ROOT, 'node_modules/oxlint/bin/oxlint');
    const { stdout, stderr } = spawnSync(process.execPath, [bin, '-f', 'json', file], { cwd: dir, encoding: 'utf8' });
    try {
      return JSON.parse(stdout)
        .diagnostics.map((d) => d.code)
        .sort();
    } catch {
      throw new Error(`oxlint did not return JSON:\n${stdout}${stderr}`);
    }
  };

  it('reports hardcoded text and the JS plugin rules', () => {
    expect(lint(BAD)).toEqual([
      'local(no-hardcoded-a11y-text)',
      'react(jsx-no-literals)',
      'simple-import-sort(imports)',
      'unused-imports(no-unused-imports)',
    ]);
  });

  it('accepts catalogue text, spacers and punctuation', () => {
    expect(lint(GOOD)).toEqual([]);
  });
});
