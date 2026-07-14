/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // T-Mobile brand magenta — the ONE primary action color.
        // Full 9-stop scale; the 500 step is the canonical brand magenta
        // and matches the design-token --tmo-magenta.
        magenta: {
          50:  '#FEE5F1',
          100: '#FCC2DF',
          200: '#F88BC1',
          300: '#F254A2',
          400: '#EB2287',
          500: '#E20074',
          600: '#B80060',
          700: '#8E004A',
          800: '#660035',
          900: '#3D0020',
        },
        // T-Mobile design-token aliases mirroring `--tmo-*` CSS vars in
        // globals.css. SME branch components use these directly.
        tmo: {
          magenta: {
            DEFAULT: '#E20074',
            press:   '#B5005C',
            dark:    '#8A0046',
            bright:  '#FF0F8F',
            300:     '#F4A6CE',
            100:     '#FCE3F0',
            50:      '#FEF3F8',
          },
          ink:        '#1A1A1A',
          'gray-800': '#3A3A3C',
          'gray-600': '#6A6A6E',
          'gray-400': '#9A9AA0',
          'gray-300': '#C9C9CF',
          'gray-200': '#E3E3E8',
          'gray-100': '#F1F1F4',
          'gray-050': '#F8F8FA',
          // Status colors (paired text+bg per status pill).
          success:    '#008A00',
          'success-bg': '#E7F5E7',
          info:       '#0050C8',
          'info-bg':  '#E4EDFB',
          warning:    '#C77400',
          'warning-bg': '#FBF0DD',
          error:      '#C0392B',
          'error-bg': '#FBEAEA',
        },
        // Legacy `ink` palette kept for non-SME UI (admin, user query).
        // SME branch prefers `tmo-gray-*`.
        ink: {
          900: '#000000',
          800: '#191919',
          700: '#2D2D2D',
          600: '#525252',
          500: '#6A6A6A',
          400: '#A3A3A3',
          300: '#D5D5D5',
          200: '#E8E8E8',
          100: '#F3F3F3',
          50:  '#F6F6F6',
        },
      },
      fontFamily: {
        // Default Inter (legacy + non-SME UI). SME components use `font-tmo`
        // for Hanken Grotesk (stand-in for T-Mobile's proprietary TeleNeo).
        sans: ['InterVariable', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        tmo:  ['"Hanken Grotesk"', '"TeleGrotesk Next"', '"Helvetica Neue"', 'Arial', 'sans-serif'],
      },
      boxShadow: {
        'tmo-card':    '0 1px 2px rgba(0,0,0,.06), 0 4px 12px rgba(0,0,0,.08)',
        'tmo-popover': '0 12px 32px rgba(0,0,0,.12)',
        // Magenta glow — reserved for the ONE primary CTA per screen.
        'tmo-cta':     '0 8px 24px rgba(226,0,116,0.32)',
      },
      borderRadius: {
        'tmo-card':  '16px',
        'tmo-input': '10px',
        'tmo-sm':    '8px',
      },
    },
  },
  plugins: [],
}
