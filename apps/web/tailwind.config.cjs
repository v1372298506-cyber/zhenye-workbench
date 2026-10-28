const path = require('node:path');
module.exports = {
  content: [path.join(__dirname, 'src/features/auth/**/*.{ts,tsx}')],
  prefix: 'si-',
  important: '#signin-screen',
  corePlugins: { preflight: false },
  theme: { extend: { colors: {
    'auth-contrast': '#fcf6f7', 'auth-ink': 'var(--auth-ink)', 'auth-paper': 'var(--auth-paper)',
    'auth-text': 'var(--auth-text)', 'auth-muted': 'var(--auth-muted)',
    'auth-line': 'var(--auth-line)', 'auth-accent': 'var(--auth-accent)',
  } } },
};
