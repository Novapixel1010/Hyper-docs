declare module 'virtual:site-version' {
  /** `null` when the version badge is disabled. */
  const siteVersion: { label: string; link: string | null } | null;
  export default siteVersion;
}
