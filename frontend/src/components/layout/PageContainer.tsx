import React from 'react';

interface PageContainerProps {
  children: React.ReactNode;
  maxWidth?: 'default' | 'narrow' | 'full';
  className?: string;
}

export const PageContainer: React.FC<PageContainerProps> = ({
  children,
  maxWidth = 'default',
  className = '',
}) => {
  const widthClass =
    maxWidth === 'narrow'
      ? 'max-w-4xl'
      : maxWidth === 'full'
      ? 'w-full'
      : 'max-w-[1440px] mx-auto';

  return <div className={`${widthClass} space-y-6 pb-10 ${className}`}>{children}</div>;
};
