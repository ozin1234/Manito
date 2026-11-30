// The static home and /classic use the same consent, camera and pagination rules.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
export function browserMobileHelpers() {
  const groups = [
    ['photo-consent.ts', ['PHOTO_CONSENT_KEY', 'PHOTO_CONSENT_VERSION', 'hasPhotoConsent', 'photoConsentRecord']],
    ['report-camera.ts', ['stopReportCamera', 'cameraPhoto']],
    ['my-reports.ts', ['MY_REPORTS_PAGE_SIZE', 'myReportPage', 'myReportPageForId']],
  ];
  const names = [], blocks = [];
  for (const [file, wanted] of groups) {
    let source = readFileSync(new URL('../lib/' + file, import.meta.url), 'utf8');
    if (file === 'my-reports.ts') {
      const start = source.indexOf('export const MY_REPORTS_PAGE_SIZE = '), end = source.indexOf('export function readMyReports(');
      if (start < 0 || end <= start) throw new Error('Missing shared pagination section');
      source = source.slice(start, end);
    }
    if (wanted.some(name => !source.includes(name)) || /^import\s/m.test(source)) throw new Error('Invalid shared mobile helper: ' + file);
    blocks.push(source);
    names.push(...wanted);
  }
  const js = stripTypeScriptTypes(blocks.join('\n')).replace(/^export\s+/gm, '').replace(/[ \t]+$/gm, '');
  return `const mobileReport = (() => {\n${js}\nreturn { ${names.join(', ')} };\n})();`;
}
