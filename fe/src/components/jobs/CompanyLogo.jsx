import { assetUrl } from '@/utils/assetUrl';
import { useState } from 'react';
import { BsBuilding } from 'react-icons/bs';

const CompanyLogo = ({ company, className = 'h-14 w-14' }) => {
  const [broken, setBroken] = useState(false);
  const src = assetUrl(company?.logo_url || company?.company_logo_url);
  return (
    <span className={`company-logo ${className}`}>
      {src && !broken ? <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} /> : <BsBuilding aria-hidden="true" />}
    </span>
  );
};

export default CompanyLogo;
