import React from 'react';

export const Background: React.FC = () => {
  return (
    <div
      className="fixed inset-0 -z-10 bg-navy-950 pointer-events-none"
      style={{
        backgroundImage: `
          radial-gradient(circle at 15% 15%, rgba(14, 165, 233, 0.08) 0%, transparent 45%),
          radial-gradient(circle at 85% 20%, rgba(56, 189, 248, 0.06) 0%, transparent 45%),
          radial-gradient(circle at 50% 90%, rgba(99, 102, 241, 0.07) 0%, transparent 50%)
        `,
      }}
    />
  );
};