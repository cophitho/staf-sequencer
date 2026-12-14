// Our own XML report style sheets (Task 49): horizontal, expand, report. Copied next to XML reports that
// reference them by bare name, so the report opens styled in any browser.
import expand from './expand.xsl?raw';
import horizontal from './horizontal.xsl?raw';
import report from './report.xsl?raw';

export const STYLE_SHEETS: Record<string, string> = {
  'horizontal.xsl': horizontal,
  'expand.xsl': expand,
  'report.xsl': report,
};

export const STYLE_SHEET_NAMES = Object.keys(STYLE_SHEETS);
