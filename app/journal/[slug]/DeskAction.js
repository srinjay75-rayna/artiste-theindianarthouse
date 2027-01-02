import { ArrowUpRight } from 'lucide-react';

export default function DeskAction({ children, href, className = '', ...props }) {
  const Tag = href ? 'a' : 'button';
  return <Tag href={href} className={`house-action ${className}`} {...props}>
    {children}<ArrowUpRight size={15} aria-hidden="true"/>
  </Tag>;
}
