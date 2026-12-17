import { useState } from 'react';
import { FiChevronDown, FiGrid, FiMapPin, FiSearch, FiX } from 'react-icons/fi';
import { categoryName, LOCATIONS } from './options';

/** Category + keyword + city + button. onSearch receives { search, category, location }. */
const SearchBar = ({ categories, initial = {}, onSearch }) => {
  const [v, setV] = useState({ search: '', category: '', location: '', ...initial });
  const set = (k) => (e) => setV((prev) => ({ ...prev, [k]: e.target.value }));

  return (
    <form
      role="search"
      className="searchbar"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch({ ...v, search: v.search.trim() });
      }}
    >
      <label className="cell select">
        <FiGrid aria-hidden="true" />
        <select aria-label="Danh mục" value={v.category} onChange={set('category')}>
          <option value="">Tất cả danh mục</option>
          {categories.map((c) => <option key={c._id} value={c._id}>{categoryName(c)}</option>)}
        </select>
        <FiChevronDown aria-hidden="true" className="caret" />
      </label>
      <label className="cell grow">
        <FiSearch aria-hidden="true" />
        <input type="text" aria-label="Từ khóa" placeholder="Vị trí, công ty, kỹ năng..." value={v.search} onChange={set('search')} />
        {v.search && (
          <button type="button" className="clear" aria-label="Xóa từ khóa" onClick={() => setV((p) => ({ ...p, search: '' }))}><FiX /></button>
        )}
      </label>
      <label className="cell select">
        <FiMapPin aria-hidden="true" />
        <select aria-label="Địa điểm" value={v.location} onChange={set('location')}>
          <option value="">Tất cả địa điểm</option>
          {LOCATIONS.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <FiChevronDown aria-hidden="true" className="caret" />
      </label>
      <button type="submit" className="go"><FiSearch aria-hidden="true" /> Tìm kiếm</button>
    </form>
  );
};

export default SearchBar;
