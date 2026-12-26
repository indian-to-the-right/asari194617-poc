export type RouteDraft = {
  label: string;
  origin: string;
  destination: string;
};

export type SavedRoute = RouteDraft & { id: string };

export const routeFieldLimits = { label: 40, origin: 96, destination: 96 };

type RouteErrors = Partial<Record<keyof RouteDraft, string>>;

const pointPattern = /^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/;

function clean(value: string) {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
}

function endpoint(value: string) {
  const text = clean(value);
  const coordinates = pointPattern.exec(text.normalize('NFKC'));
  if (!coordinates) return { value: text, valid: true };
  const latitude = Number(coordinates[1]);
  const longitude = Number(coordinates[2]);

  return {
    value: `${latitude},${longitude}`,
    valid: Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180,
  };
}

export function validateRouteDraft(input: RouteDraft) {
  const origin = endpoint(input.origin);
  const destination = endpoint(input.destination);
  const draft = {
    label: clean(input.label),
    origin: origin.value,
    destination: destination.value,
  };
  const errors: RouteErrors = {};

  if (!draft.label || draft.label.length > routeFieldLimits.label) {
    errors.label = '経路名を40文字以内で入力してください。';
  }
  if (!draft.origin || clean(input.origin).length > routeFieldLimits.origin) {
    errors.origin = '出発地を96文字以内で入力してください。';
  } else if (!origin.valid) {
    errors.origin = '緯度は−90〜90、経度は−180〜180で入力してください。';
  }
  if (
    !draft.destination ||
    clean(input.destination).length > routeFieldLimits.destination
  ) {
    errors.destination = '目的地を96文字以内で入力してください。';
  } else if (!destination.valid) {
    errors.destination = '緯度は−90〜90、経度は−180〜180で入力してください。';
  }

  return { draft, errors };
}

export function directionsUrl({
  origin,
  destination,
}: Pick<SavedRoute, 'origin' | 'destination'>) {
  const query = new URLSearchParams({
    api: '1',
    origin,
    destination,
    travelmode: 'driving',
  });

  return `https://www.google.com/maps/dir/?${query.toString()}`;
}
