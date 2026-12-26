import styles from './SwipeableCard.module.css'

export default function SwipeableCard({
  children,
  onSwipeRight,
  onSwipeLeft,
  onDoubleTap,
  rightLabel = 'Mark Paid',
  rightIcon = '✓',
  rightTone = 'success', // success | primary | amber
  leftLabel = 'Edit',
  leftIcon = '✎',
  leftTone = 'amber', // amber | danger | blue
  threshold = 75,
  disabled = false,
  className = '',
  style = {},
}) {
  return (
    <div
      className={`${styles.swipeContainer} ${className}`}
      style={style}
    >
      <div className={styles.cardContent}>{children}</div>
    </div>
  )
}
