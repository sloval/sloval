// The Noto Sans release whose fonts the PDF renderer embeds, pinned by SHA-256: the ZIP itself, and
// the files taken from it. `pnpm fonts` checks them on every run, and test/fonts.test.ts holds the
// generated module and the licence copy to them.

export const NOTO_RELEASE = {
  url: 'https://github.com/notofonts/latin-greek-cyrillic/releases/download/NotoSans-v2.015/NotoSans-v2.015.zip',
  sha256: '0c34df072a3fa7efbb7cbf34950e1f971a4447cffe365d3a359e2d4089b958f5',
};

/**
 * The hinted TrueType fonts, embedded unchanged, and the module constant each becomes. Not the smaller
 * unhinted ones: pdf-lib's subsetting (fontkit 1.1.1) drops most of their glyphs, so the PDF shows
 * blanks, while the hinted ones subset correctly, ligatures included.
 */
export const FONT_FILES = [
  { constant: 'NOTO_SANS_REGULAR', entry: 'NotoSans/hinted/ttf/NotoSans-Regular.ttf', sha256: '478c558ea716033cd60c03438f628dfa75694dcf6b5f6d505a2f05fd2b4f3823' },
  { constant: 'NOTO_SANS_BOLD', entry: 'NotoSans/hinted/ttf/NotoSans-Bold.ttf', sha256: '1df075a380fc7cb898acf64c1f7b3b4dd780de3caa860178bf929de35817a913' },
] as const;

/** The SIL Open Font License 1.1, which must travel with the fonts. */
export const LICENCE = { entry: 'OFL.txt', sha256: 'cee9892f9f0cc8fe882c9e9537ee6a89621d86ee7ceaf70b02e2b2b1c25c061a' };
