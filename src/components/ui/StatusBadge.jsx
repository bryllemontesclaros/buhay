import styles from './StatusBadge.module.css'

export function StatusBadge({ tone = 'neutral', children, onClick, className = '', ...props }) {
  const toneClass = styles[tone] || styles.neutral
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${styles.badge} ${styles.interactive} ${toneClass} ${className}`}
        {...props}
      >
        {children}
      </button>
    )
  }
  return (
    <span className={`${styles.badge} ${toneClass} ${className}`} {...props}>
      {children}
    </span>
  )
}
