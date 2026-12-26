/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace']
      },
      colors: {
        pitch: {
          950: '#050912',
          900: '#0A101E',
          850: '#0F172A',
          800: '#152036',
          700: '#1E2D4A',
          600: '#2E4063'
        }
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(16, 185, 129, 0.2), 0 8px 30px -8px rgba(16, 185, 129, 0.25)',
        card: '0 12px 32px -12px rgba(2, 6, 23, 0.7)'
      }
    }
  },
  plugins: []
};
