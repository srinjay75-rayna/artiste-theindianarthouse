/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,ts,jsx,tsx,mdx}', './components/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: { extend: {
    colors: { ink: '#231F1E', clay: '#B88746', muted: '#746F66' },
    fontFamily: { display: ['Cormorant Garamond', 'Cinzel', 'Georgia', 'serif'], sans: ['Montserrat', 'Arial', 'sans-serif'] },
    boxShadow: { soft: '0 18px 55px rgba(35,31,30,.10)' },
  } },
  plugins: [],
};
