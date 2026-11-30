export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#0D0D12', 900: '#0D0D12', 800: '#13131A', 700: '#1B1B24', 600: '#24242F', 500: '#2E2E3B', 400: '#4A4A5A' },
        fg: { DEFAULT: '#F5F5FA', muted: '#A9A9BC', dim: '#6E6E82' },
        brand: { DEFAULT: '#A78BFA', violet: '#6E00FF', magenta: '#E81CFF', orange: '#FF8A00', soft: '#C4B5FD' },
        ok: '#26A879', warn: '#F5A524', bad: '#F0506E',
      },
      fontFamily: { display: ['Outfit', 'system-ui', 'sans-serif'], sans: ['Inter', 'system-ui', 'sans-serif'] },
      backgroundImage: { brand: 'linear-gradient(100deg,#6E00FF 0%,#E81CFF 55%,#FF8A00 100%)' },
      screens: { xs: '380px' },
    },
  },
  plugins: [],
};
