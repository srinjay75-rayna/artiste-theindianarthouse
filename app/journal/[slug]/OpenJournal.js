import { useEffect, useRef } from 'react';

// Each letter starts on the baseline and finishes at the next joining stroke.
const alphabet = {
  a:[12,'Q7 -13 10 -7C5 -14 -2 2 5 0Q8 -1 10 -8Q6 4 12 0'],
  d:[13,'Q7 -13 10 -7C5 -14 -2 2 5 0Q9 -1 14 -19Q6 4 13 0'],
  e:[10,'C15 -11 3 -11 2 -4Q1 4 10 0'],
  f:[9,'C18 -25 8 -25 4 -6L0 10Q-3 17 5 2L3 -4Q6 1 9 0'],
  g:[12,'Q7 -13 10 -7C5 -14 -2 2 5 0Q8 -1 10 -9C7 13 -2 17 2 9L12 0'],
  h:[13,'C19 -24 8 -26 2 0Q14 -17 10 -4Q8 2 13 0'],
  i:[7,'Q9 -16 4 -5Q1 3 7 0M7 -13l.1 -.4'],
  k:[14,'C19 -24 8 -26 2 0C13 -16 18 -8 6 -5Q8 3 14 0'],
  l:[8,'C17 -24 6 -25 2 -5Q0 3 8 0'],
  m:[20,'Q8 -13 3 0Q14 -18 10 0Q22 -17 17 -4Q15 2 20 0'],
  n:[14,'Q8 -13 3 0Q15 -18 11 -4Q9 2 14 0'],
  o:[11,'Q5 -9 9 -8C3 -14 -2 4 6 0Q10 -3 8 -8Q7 -4 11 -4'],
  p:[13,'L6 -9L0 10Q6 -12 11 -8Q15 -4 6 -1Q8 2 13 0'],
  r:[10,'Q8 -12 4 -8Q2 -5 8 -7Q4 2 10 0'],
  s:[10,'L8 -9Q5 -7 7 -4Q9 3 2 -1Q6 2 10 0'],
  t:[9,'L10 -16Q-2 5 9 0M2 -10l11 -1'],
  w:[17,'Q9 -16 4 -5Q1 6 10 -6Q7 6 14 -2Q18 -13 14 -7Q13 -4 17 -4'],
  y:[13,'Q9 -16 4 -5Q1 6 12 -8C8 11 -3 17 1 9L13 0'],
  ' ':[10,''],
};

function script(text) {
  let x = 0;
  return Array.from(text, letter => {
    const [width, stroke] = alphabet[letter];
    // Curves use absolute coordinates within each glyph, so shift their control points too.
    const glyph = stroke.replace(/[QCLM][^A-Za-z]+/g, segment => {
      let index = 0;
      return segment.replace(/-?\d+/g, n => index++ % 2 ? n : Number(n) + x);
    });
    const result = 'M' + x + ' 0' + glyph;
    x += width;
    return result;
  }).join('');
}

// SVG restarts the dash pattern at each move. Time each continuous stroke separately.
const lines = ['in the stillness', 'of morning', 'words find', 'their way'].map(line =>
  script(line).split(/(?=M)/).filter(stroke => /[QLCl]/.test(stroke))
);
const page = 'M0 0 Q42 -22 127 -15 T259 -13 L259 269 C189 277 66 255 0 282Z';

export default function OpenJournal() {
  const writing = useRef(null);
  const pen = useRef(null);
  useEffect(() => {
    const rows = Array.from(writing.current.children, group => {
      let length = 0;
      const strokes = Array.from(group.children, path => {
        const start = length;
        length += path.getTotalLength();
        return { path, start, end: length };
      });
      return { strokes, length };
    });
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let frame;
    function start() {
      cancelAnimationFrame(frame);
      const still = reduce.matches;
      const begin = performance.now();
      function draw(now) {
        if (!writing.current || !pen.current) return;
        const time = still ? 15000 : Math.max(0, now - begin) % 18000;
        const row = Math.min(3, Math.floor(time / 3600));
        const phase = (time - row * 3600) / 3000;
        const fraction = Math.min(1, phase);
        const { strokes, length } = rows[row];
        const distance = length * fraction;
        const active = strokes.find(s => s.end >= distance);
        rows.forEach((line, i) => line.strokes.forEach(stroke => {
          const offset = i < row || (i === row && stroke.end <= distance) ? 0
            : stroke === active ? (stroke.end - distance) / (stroke.end - stroke.start) : 1;
          if (stroke.offset !== offset) {
            stroke.path.style.strokeDashoffset = String(offset);
            stroke.offset = offset;
          }
        }));
        writing.current.style.opacity = String(Math.min(1, (18000 - time) / 950));
        const tip = active.path.getPointAtLength(distance - active.start);
        const lift = Math.min(1, Math.max(0, (phase - 1) * 5));
        const turn = (1 - Math.cos(Math.PI * lift)) / 2;
        const x = tip.x * (row === 3 ? 1 : 1 - turn);
        const y = row * 39 + tip.y + (row === 3 ? -12 * turn : 39 * turn - 25 * Math.sin(Math.PI * lift));
        pen.current.setAttribute('transform', `translate(${x} ${y}) rotate(${-27 + 2*Math.sin(time/490)}) scale(.82)`);
        pen.current.style.opacity = String(Math.min(1,(18000-time)/550,time/340));
        if (!still) frame = requestAnimationFrame(draw);
      }
      draw(begin);
    }
    start();
    reduce.addEventListener('change',start);
    return () => { cancelAnimationFrame(frame); reduce.removeEventListener('change',start); };
  },[]);

  return <svg className="mt-5 block w-full overflow-visible" viewBox="0 0 740 424" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="leaf">
        <stop stopColor="#b49d77"/><stop offset=".04" stopColor="#e1cfab"/><stop offset=".17" stopColor="#fcf2db"/>
        <stop offset=".45" stopColor="#fffaf0"/><stop offset=".92" stopColor="#fff6df"/><stop offset="1" stopColor="#eddcb9"/>
      </linearGradient>
      <linearGradient id="brass" x2="0" y2="1">
        <stop stopColor="#754317"/><stop offset=".28" stopColor="#ffedac"/><stop offset=".55" stopColor="#c08937"/><stop offset=".85" stopColor="#875322"/><stop offset="1" stopColor="#f9db8b"/>
      </linearGradient>
      <linearGradient id="lacquer" x2="0" y2="1">
        <stop stopColor="#061d19"/><stop offset=".23" stopColor="#477260"/><stop offset=".32" stopColor="#90a89b"/><stop offset=".41" stopColor="#284f42"/><stop offset=".8" stopColor="#061b16"/><stop offset="1" stopColor="#20392e"/>
      </linearGradient>
      <filter id="bookShadow" x="-40%" y="-40%" width="180%" height="200%"><feDropShadow dx="1" dy="19" stdDeviation="13" floodColor="#4a311c" floodOpacity=".27"/></filter>
      <filter id="penShadow" x="-50%" y="-200%" width="200%" height="600%"><feDropShadow dx="-4" dy="8" stdDeviation="4" floodColor="#352618" floodOpacity=".3"/></filter>
    </defs>
    <g transform="translate(342 74) rotate(-5)">
      <rect x="-276" y="-16" width="552" height="312" rx="13" fill="#19382e" stroke="#102820" strokeWidth="4" filter="url(#bookShadow)"/>
      <rect x="-269" y="-10" width="538" height="300" rx="8" fill="none" stroke="#cb9c52" strokeDasharray="3 2"/>
      {[-1,1].map(side => <g key={side} transform={`scale(${side} 1)`}>
        {[14,11,8,5,2].map(d => <path key={d} d={page} transform={`translate(${d*.33} ${d})`} fill="#ebd6ab" stroke="#ba9761" strokeWidth=".85"/>)}
        <path d={page} fill="url(#leaf)" stroke="#dec597"/>
        {Array.from({length:10},(_,i) => <path key={i} transform={`translate(0 ${69+i*19.5})`} d="M25 4 Q68 -2 126 0 T236 0" fill="none" stroke="#b3a990" strokeWidth=".65" opacity=".54"/>)}
        <path d="M24 44Q69 37 126 39T235 39" fill="none" stroke="#bf9151"/>
        <path d="M123 39l5 -4 5 4 -5 4Z" fill="#b78b4a"/>
      </g>)}
      <path d="M0 0V282" stroke="#9b774b" opacity=".55"/>
      <path d="M-2 274q0 29 -19 60l13 -4 7 8q18 -41 13 -67" fill="#8e392c"/>
      <path d="M4 275q1 26 -14 55" fill="none" stroke="#d09062"/>
      <g fill="#56452d" textAnchor="middle" fontFamily="Cormorant Garamond, Georgia, serif">
        <text x="-131" y="25" fontSize="11" letterSpacing="3">ARTISTE</text>
        <text x="-132" y="88" fontSize="37" fontStyle="italic">Journal</text>
        <text x="-130" y="254" fontSize="13">I</text>
        <text x="130" y="254" fontSize="13">II</text>
      </g>
      <g fill="none" stroke="#29483e" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.45">
        {['a new day','a fresh page','a little time','to think'].map((line,i) => <path key={line} transform={`translate(-213 ${128+i*28})`} d={script(line)}/>)}
        <g transform="translate(38 89)">
          <g ref={writing}>
            {lines.map((line,i) => <g key={i} transform={`translate(0 ${i*39})`}>
              {line.map((d,j) => <path key={j} d={d} pathLength="1" strokeDasharray="1" strokeDashoffset="1"/>)}
            </g>)}
          </g>
          <g ref={pen} transform="translate(100 105) rotate(-35)" stroke="none" filter="url(#penShadow)">
            <path d="M0 0Q14 -2 24 -10L43 -8V8L24 10Q14 3 0 0" fill="url(#brass)" stroke="#90632a"/>
            <path d="M0 0H24m-8 0 10 -6 9 6 -9 6Z" stroke="#593812" strokeWidth=".8"/>
            <circle cx="22" cy="0" r="2" fill="#402c17"/>
            <path fill="url(#lacquer)" d="M37 -10Q60 -8 84 -13H216Q239 -12 239 0T216 13H84Q60 8 37 10Z"/>
            {[37,76,83,186,192,220].map((x,i) => <rect key={x} x={x} y={i ? -13 : -10} width={i%2 ? 3 : 5} height={i ? 26 : 20} fill="url(#brass)"/>)}
            <path d="M224 -6Q206 -12 151 -6Q144 -3 152 -1L220 -2Z" fill="url(#brass)"/>
          </g>
        </g>
      </g>
    </g>
  </svg>;
}
