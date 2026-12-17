import { setLang, useLang } from '@/i18n';
import { toggleTheme, useTheme } from '@/theme';
import { FiMoon, FiSun } from 'react-icons/fi';

/** Light/Dark switch + Vietnamese/English switch, shown in every header. */
const Toggles = ({ className = '' }) => {
  const theme = useTheme();
  const lang = useLang();
  const dark = theme === 'dark';

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div className="lang-switch" role="group" aria-label="Đổi ngôn ngữ" data-no-i18n>
        {['vi', 'en'].map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            aria-pressed={lang === l}
            title={l === 'vi' ? 'Tiếng Việt' : 'English'}
            className={lang === l ? 'on' : ''}
          >
            {l.toUpperCase()}
          </button>
        ))}
      </div>
      <button type="button" onClick={toggleTheme} className="theme-switch" aria-label={dark ? 'Giao diện sáng' : 'Giao diện tối'} title={dark ? 'Giao diện sáng' : 'Giao diện tối'}>
        {dark ? <FiSun key="sun" /> : <FiMoon key="moon" />}
      </button>
    </div>
  );
};

export default Toggles;
