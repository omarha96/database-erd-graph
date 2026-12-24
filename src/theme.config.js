/* Look of the app. Every value becomes a CSS variable (see ui/theme.js):
   colors.light.surfaceMuted → --surface-muted. The first block of colors is
   what the ui components use; anything after it is this app's own. */
export default {
  separator: 12, // px between views, and around them
  separatorCompact: 8, // the same on small screens
  radius: { view: 12, control: 8 }, // px
  controlSize: 32, // px, height of buttons and inputs
  compactBelow: 760, // px, width under which side panes stack and the toolbar scrolls
  font: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  colors: {
    light: {
      appBackground: '#E2E8F0', // the separators
      surface: '#FFFFFF',
      surfaceMuted: '#F8FAFC', // headers, footers, the canvas
      surfaceHover: '#E2E8F0',
      border: '#CBD5E1',
      handle: '#94A3B8', // grip on a separator
      text: '#111827',
      textMuted: '#475569',
      accent: '#5146B8',
      onAccent: '#FFFFFF',

      erdHeader: '#5146B8',
      erdHeaderText: '#FFFFFF',
      erdRow: '#FFFFFF',
      erdRowAlt: '#F8FAFC',
      erdRowText: '#111827',
      erdType: '#64748B',
      erdEdge: '#94A3B8',
      erdPk: '#B45309',
      erdFk: '#4338CA',
      diffAdd: '#1a7f37',
      diffAddBg: '#dafbe1',
      diffRemove: '#cf222e',
      diffRemoveBg: '#ffebe9',
      diffModify: '#9a6700',
      diffModifyBg: '#fff8c5',
      diffContext: '#6a737d',
    },
    dark: {
      appBackground: '#070C18',
      surface: '#0F172A',
      surfaceMuted: '#111827',
      surfaceHover: '#1E293B',
      border: '#475569',
      handle: '#64748B',
      text: '#F8FAFC',
      textMuted: '#CBD5E1',
      accent: '#A29AFF',
      onAccent: '#0F172A',

      erdHeader: '#4F46B5',
      erdHeaderText: '#FFFFFF',
      erdRow: '#1E293B',
      erdRowAlt: '#172033',
      erdRowText: '#F1F5F9',
      erdType: '#94A3B8',
      erdEdge: '#64748B',
      erdPk: '#FBBF24',
      erdFk: '#A5B4FC',
      diffAdd: '#3fb950',
      diffAddBg: 'rgba(63, 185, 80, 0.15)',
      diffRemove: '#f85149',
      diffRemoveBg: 'rgba(248, 81, 73, 0.15)',
      diffModify: '#d29922',
      diffModifyBg: 'rgba(210, 153, 34, 0.15)',
      diffContext: '#8b949e',
    },
  },
};
