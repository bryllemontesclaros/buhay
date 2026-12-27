import LegalPageLayout from './LegalPageLayout'

const SUMMARY_POINTS = [
  'Covers your account, multi-account balances, income & expense logs, bills, budgets, and savings goals.',
  'Zero bank credentials stored — Buhay never requests, stores, or accesses your bank logins, PINs, or OTPs.',
  'Explains manual tracking, privacy display mode, CSV/JSON backups, and account deletion rights.',
]

const SECTIONS = [
  {
    title: 'What this policy covers',
    paragraphs: [
      'This Privacy Policy explains how Buhay handles information when you visit the website, create an account, and use the web application for personal financial tracking, cashflow forecasting, bills management, and net worth calculations.',
      'It is written to match the product as it exists today: a calendar-first personal finance tracker based on manual records and planned entries.',
    ],
  },
  {
    title: 'Information Buhay collects',
    paragraphs: ['Depending on how you use the product, Buhay may store the following information under your authenticated account:'],
    bullets: [
      'Account and profile information such as your name, email address, password-based authentication managed by Firebase, and email-verification status.',
      'Financial records including manual cash & bank account balances, income logs, expense entries, recurring bills, subscriptions, debt records, envelope budget limits, savings goals, and crypto holdings.',
      'Forecast settings such as manual calendar balance adjustments and recurring transaction schedules.',
      'App preferences including currency symbol, in-app notification preferences, and privacy-mode display toggle.',
      'Feedback or support messages submitted directly through the application.',
    ],
  },
  {
    title: 'Zero bank credentials policy',
    paragraphs: [
      'Buhay does not connect to your bank accounts through screen-scraping, third-party data aggregators, or automated credential storage.',
      'We never ask for, collect, or store your online banking passwords, credit card PINs, SMS OTPs, or API credentials. Do not enter banking credentials in notes or feedback.',
    ],
  },
  {
    title: 'How Buhay uses your information',
    bullets: [
      'To securely authenticate your account, maintain your login session, and enable password recovery or email verification flows.',
      'To provide core financial calculations, including 30-day cashflow forecasts, multi-account net worth aggregation, bill due alerts, and budget pacing.',
      'To sync your saved records across your devices signed in to your account.',
      'To display customizable in-app alerts and notifications that you explicitly turn on.',
      'To troubleshoot technical bugs and maintain platform reliability.',
    ],
  },
  {
    title: 'When information is shared',
    paragraphs: ['Buhay does not sell, rent, or monetize your personal data or financial logs with advertisers or data brokers. Information is processed only by essential infrastructure providers:'],
    bullets: [
      'Google Firebase, for encrypted cloud database storage and authentication.',
      'Vercel, for hosting and serving the web application.',
      'Law enforcement or regulatory authorities only when strictly required by applicable law or court order.',
    ],
  },
  {
    title: 'Data retention, export, and deletion',
    bullets: [
      'Financial records are stored with your account until you remove them or complete account deletion.',
      'You can export a CSV ledger or JSON backup from Settings. JSON backups contain records, not receipt image files; exported files are not encrypted by Buhay.',
      'You can delete individual transactions or accounts, and reset your financial records in Settings.',
      'Account deletion in Settings attempts to remove account records and associated receipt files before deleting access. If deletion fails, use the recovery controls or contact support. Downloads, records on other devices and provider retention may require separate action.',
    ],
  },
  {
    title: 'Trusted-device offline records',
    paragraphs: [
      'Offline saving requires your consent on a trusted device. Unsynced transactions may remain in browser storage until they sync or you remove them. Buhay does not encrypt these local entries; do not enable offline saving on shared or public devices.',
      'Privacy Mode hides financial values on screen; it does not encrypt or remove your data.',
    ],
  },
  {
    title: 'Your choices and privacy rights',
    paragraphs: [
      'Settings provides controls to review, export and remove the records you enter.',
      'Under applicable data privacy laws, including the Philippine Data Privacy Act of 2012 (Republic Act No. 10173) and international standards, you have rights to access, rectify, port, and erase your personal data.',
    ],
    bullets: [
      'Toggle Privacy Mode at any time to hide financial figures for screen sharing or public use.',
      'Update account details, currency preferences, and notification toggles directly in Settings.',
      'Export your available records before making major changes or closing your account.',
      'Contact our support team for any privacy inquiries or assistance.',
    ],
  },
  {
    title: 'Security and encryption',
    paragraphs: [
      'Buhay uses encrypted HTTPS connections and authenticated Firebase access controls for cloud records. Local offline transactions and downloaded backup files are not encrypted by Buhay.',
      'While the app includes security safeguards, no internet-based platform is completely infallible. We encourage users to maintain strong, unique passwords.',
    ],
  },
  {
    title: 'Updates and contact',
    paragraphs: [
      'We may update this Privacy Policy to reflect improvements in our architecture or changes in legal requirements. Material updates will be published on this page with a revised date.',
      'For privacy-related questions or data requests, please contact our support team at support@buhay.app.',
    ],
  },
]

export default function PrivacyPolicy() {
  return (
    <LegalPageLayout
      eyebrow="Privacy Policy"
      title="How Buhay protects your account and personal financial data."
      intro="This page explains what information Buhay stores, why it is used, why bank passwords are not required, and how you can export or delete your financial data at any time."
      metaTitle="Privacy Policy — Buhay"
      metaDescription="Read how Buhay handles your personal finance data, cashflow logs, privacy mode, and CSV/JSON data export."
      metaPath="/privacy"
      summaryPoints={SUMMARY_POINTS}
      sections={SECTIONS}
    />
  )
}
