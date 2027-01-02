import styles from './desk.module.css';

export default function Typewriter() {
  return <svg viewBox="0 0 240 165" aria-hidden="true" className="mx-auto w-full max-w-[220px]">
    <defs>
      <linearGradient id="enamel" x2="0" y2="1">
        <stop stopColor="#a85137"/><stop offset=".35" stopColor="#843620"/><stop offset="1" stopColor="#53271f"/>
      </linearGradient>
      <linearGradient id="roller" x2="0" y2="1">
        <stop stopColor="#14221e"/><stop offset=".28" stopColor="#54625a"/><stop offset=".7" stopColor="#12231e"/>
      </linearGradient>
    </defs>
    <ellipse cx="120" cy="151" rx="94" ry="8" fill="#10231d" opacity=".55"/>
    <g className={styles.carriage}>
      <path d="M42 59V36h-9" fill="none" stroke="#cea065" strokeWidth="4" strokeLinecap="round"/>
      <rect x="33" y="49" width="174" height="18" rx="5" fill="url(#roller)" stroke="#dcb47a"/>
      {[26,204].map(x=><rect key={x} x={x} y="51" width="10" height="15" rx="3" fill="#dea85f"/>)}
      <path d="M65 72V13Q65 8 70 8H170Q175 8 175 13V72" fill="#fff4dc" stroke="#dcba7c"/>
      <text x="120" y="24" textAnchor="middle" fontFamily="Georgia,serif" fontStyle="italic" fontSize="12" fill="#553a25">Journal</text>
      <path d="M78 31H162M78 37H151" stroke="#baa17b" strokeWidth="1.5"/>
      <path className={styles.typed} d="M98 44h44" stroke="#283e35" strokeWidth="2" strokeDasharray="3 1"/>
      <rect x="51" y="54" width="138" height="4" rx="2" fill="#c29256"/>
      <path d="M75 51v10m90 -10v10" stroke="#26362f" strokeWidth="7"/>
    </g>
    <rect x="38" y="76" width="164" height="76" rx="10" fill="#1a211b"/>
    <path d="M46 66Q47 61 55 61H185Q193 61 194 66L207 133Q209 146 198 146H42Q31 146 33 133Z" fill="url(#enamel)" stroke="#ddab69" strokeWidth="2"/>
    <path d="M52 69H188L182 86H58Z" fill="#182922" stroke="#c49152"/>
    <g className={styles.hammer}><path d="M120 78V48" stroke="#dbb075" strokeWidth="3"/><rect x="116" y="43" width="8" height="7" rx="2" fill="#845636"/></g>
    <circle cx="120" cy="77" r="10" fill="#c29858" stroke="#f6d998"/>
    <text x="120" y="81" textAnchor="middle" fontFamily="Georgia,serif" fontSize="12" fill="#1c3229">A</text>
    <path d="M52 92H188L197 137H43Z" fill="#251e19" stroke="#c99c5c"/>
    {['QWERTYUIOP','ASDFGHJKL','ZXCVBNM'].map((row,i)=>Array.from(row,(letter,j)=>
      <g key={letter} transform={`translate(${120+(j-(row.length-1)/2)*13} ${99+i*12})`}>
        <g className={styles.key} style={{animationDelay:`-${(j*5+i*3)%12 * .18}s`}}>
          <circle cy="1.5" r="5.3" fill="#946d40"/>
          <circle r="5" fill="#fff0cc" stroke="#ac8148"/>
          <text y="2" textAnchor="middle" fontFamily="monospace" fontSize="6" fill="#212f27">{letter}</text>
        </g>
      </g>))}
    <rect x="78" y="131" width="84" height="5" rx="2" fill="#d1a365"/>
  </svg>;
}
