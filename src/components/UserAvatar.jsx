import React from 'react';

import { Image } from '@/components/ui/image';
import { apiFileUrl } from '@/lib/mediaUrls';

export default function UserAvatar({ user, size = 'md', className = '' }) {
  const sizes = {
    xs: 'w-6 h-6 text-[10px]',
    sm: 'w-7 h-7 text-[10px]',
    md: 'w-8 h-8 text-xs',
    lg: 'w-12 h-12 text-sm',
  };
  const sz = sizes[size] || sizes.md;
  const photoUrl = apiFileUrl(user?.photo_url);

  if (photoUrl) {
    return (
      <Image src={photoUrl} alt={user.full_name || user.email || ''}
        className={`${sz} rounded-full object-cover border border-white flex-shrink-0 ${className}`} />
    );
  }

  const initials = user?.initials || (user?.full_name || user?.email || '?').slice(0, 2).toUpperCase();
  const color = user?.color || '#4A7BC7';

  return (
    <div className={`${sz} rounded-full flex items-center justify-center font-semibold text-white border border-white flex-shrink-0 ${className}`}
      style={{ backgroundColor: color }}>
      {initials}
    </div>
  );
}
