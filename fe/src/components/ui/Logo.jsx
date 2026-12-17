/** ITJobs mark. `sub` = small line under the name (area of the site). */
const Logo = ({ sub, compact = false }) => (
  <span className="flex items-center gap-3">
    <span className="logo-mark">IT</span>
    {!compact && (
      <span className="flex flex-col leading-none">
        <span className="text-xl font-extrabold tracking-tight text-gray-900" data-no-i18n>ITJobs</span>
        {sub && <span className="mt-1 text-xs text-gray-500">{sub}</span>}
      </span>
    )}
  </span>
);

export default Logo;
