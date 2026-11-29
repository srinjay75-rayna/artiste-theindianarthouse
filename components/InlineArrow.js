export default function InlineArrow({ color = '#B88746', className = '' }) {
  return <svg aria-hidden="true" width="11" height="11" viewBox="0 0 11 11" className={`inline-block shrink-0 ${className}`} fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M2 9L9 2M3.1 2H9V7.9" stroke={color} strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
