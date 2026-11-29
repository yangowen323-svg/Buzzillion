'use client';

import { useEffect, useState } from 'react';
import { defaultCosmeticPresentation, type CosmeticPresentation } from '@/lib/cosmetics/catalog';
import { accountRequest } from './account-client';

export function useCosmeticPresentation(enabled = true): CosmeticPresentation {
  const [presentation, setPresentation] = useState(defaultCosmeticPresentation);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void accountRequest<CosmeticPresentation>('/api/cosmetics?view=equipped', undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setPresentation(result); }, () => {});
    return () => controller.abort();
  }, [enabled]);
  return enabled ? presentation : defaultCosmeticPresentation;
}

export function useEquippedCosmetics(enabled = true) {
  return useCosmeticPresentation(enabled).equipped;
}
