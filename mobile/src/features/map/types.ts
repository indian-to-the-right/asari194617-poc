import type { ReactNode } from 'react';

import type { Spot } from '../../api';

export type MapPoint = Pick<Spot, 'id' | 'name' | 'latitude' | 'longitude'> & {
  markerLabel?: string;
};

export type MapPreviewProps = {
  height: number;
  selectedSpot: MapPoint;
  focusedSpot: MapPoint | undefined;
  spots: MapPoint[];
  onSelect: (id: number) => void;
  token?: string | null;
  onRequireAccount?: () => void;
  fallback?: ReactNode;
};
