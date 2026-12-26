import { sign } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

const ascOrigin = 'https://api.appstoreconnect.apple.com';
const pollInterval = 15_000;
const assignmentTimeout = 20 * 60_000;
const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function makeRequest({ issuer, keyId, key }) {
  function encode(value) {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
  }

  return async (path, options = {}) => {
    const now = Math.floor(Date.now() / 1_000);
    const header = encode({ alg: 'ES256', kid: keyId, typ: 'JWT' });
    const claims = encode({
      iss: issuer,
      iat: now,
      exp: now + 300,
      aud: 'appstoreconnect-v1',
    });
    const input = `${header}.${claims}`;
    const signature = sign('sha256', Buffer.from(input), {
      key,
      dsaEncoding: 'ieee-p1363',
    });
    try {
      return await fetch(new URL(path, ascOrigin), {
        ...options,
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
        headers: {
          Authorization: `Bearer ${input}.${signature.toString('base64url')}`,
          'Content-Type': 'application/json',
        },
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  };
}

function ensureStatus(response, operation, expected) {
  if (response.status !== expected) {
    throw new Error(`${operation} returned HTTP ${response.status}.`);
  }
}

export async function checkGroup(request, appId, groupId) {
  const query = new URLSearchParams({
    'filter[app]': appId,
    'filter[id]': groupId,
    'fields[betaGroups]': 'app,isInternalGroup',
    include: 'app',
  });
  const response = await request(`/v1/betaGroups?${query}`);
  ensureStatus(response, 'Looking up the TestFlight group', 200);
  const { data } = await response.json();
  const [group] = data;
  if (
    data.length !== 1 ||
    group.id !== groupId ||
    !group.attributes.isInternalGroup ||
    group.relationships?.app?.data?.id !== appId
  ) {
    throw new Error(
      'The configured TestFlight group must be an internal group for this app.',
    );
  }
}

async function checkBuildAssignment(request, relationship, buildId, deadline) {
  let path = `${relationship}?limit=200`;
  while (Date.now() < deadline) {
    const response = await request(path);
    if (response.status === 429 || response.status >= 500) return null;
    ensureStatus(response, 'Checking the TestFlight build assignment', 200);
    const { data, links } = await response.json();
    if (data.some(({ type, id }) => type === 'builds' && id === buildId))
      return true;
    if (!links?.next) return false;

    const next = new URL(links.next, ascOrigin);
    if (next.origin !== ascOrigin || next.pathname !== relationship) {
      throw new Error('Apple returned an unexpected build relationship page.');
    }
    path = `${next.pathname}${next.search}`;
  }
  return null;
}

export async function assignBuild(
  request,
  { appId, groupId, appVersion, buildNumber },
  { timeout = assignmentTimeout, wait = () => setTimeout(pollInterval) } = {},
) {
  const buildsQuery = new URLSearchParams({
    'filter[app]': appId,
    'filter[version]': buildNumber,
    'filter[expired]': 'false',
    'fields[builds]':
      'version,processingState,buildAudienceType,preReleaseVersion',
    'fields[preReleaseVersions]': 'version,platform',
    include: 'preReleaseVersion',
  });
  const deadline = Date.now() + timeout;
  const relationship = `/v1/betaGroups/${groupId}/relationships/builds`;
  let reportedConflict = false;
  while (Date.now() < deadline) {
    const response = await request(`/v1/builds?${buildsQuery}`);
    if (response.status === 429 || response.status >= 500) {
      await wait();
      continue;
    }
    ensureStatus(response, 'Looking up the uploaded build', 200);
    const { data, included = [] } = await response.json();
    const releaseVersions = new Set(
      included
        .filter(
          ({ type, attributes }) =>
            type === 'preReleaseVersions' &&
            attributes.platform === 'IOS' &&
            attributes.version === appVersion,
        )
        .map(({ id }) => id),
    );
    const matches = data.filter(
      ({ attributes, relationships }) =>
        attributes.version === buildNumber &&
        releaseVersions.has(relationships?.preReleaseVersion?.data?.id),
    );
    if (matches.length > 1)
      throw new Error(
        'Found more than one build with this iOS version and build number.',
      );

    const [build] = matches;
    if (build) {
      const { processingState, buildAudienceType } = build.attributes;
      if (processingState === 'INVALID' || processingState === 'FAILED') {
        throw new Error(
          `Apple could not process iOS build ${appVersion} (${buildNumber}).`,
        );
      }
      if (processingState === 'VALID') {
        if (buildAudienceType !== 'INTERNAL_ONLY') {
          throw new Error(
            'The selected build is not marked for internal testing only.',
          );
        }
        const linked = await checkBuildAssignment(
          request,
          relationship,
          build.id,
          deadline,
        );
        if (linked === null) {
          await wait();
          continue;
        }
        if (linked) return;

        const assigned = await request(relationship, {
          method: 'POST',
          body: JSON.stringify({ data: [{ type: 'builds', id: build.id }] }),
        });
        if (assigned.status === 204) return;
        if (assigned.status === 409) reportedConflict = true;
        if (
          assigned.status !== 409 &&
          assigned.status !== 429 &&
          assigned.status < 500
        ) {
          ensureStatus(
            assigned,
            'Assigning the build to the internal TestFlight group',
            204,
          );
        }
      }
    }
    await wait();
  }
  if (reportedConflict) {
    throw new Error(
      `Apple returned HTTP 409 while assigning iOS build ${appVersion} (${buildNumber}).`,
    );
  }
  throw new Error(
    `iOS build ${appVersion} (${buildNumber}) was not available to assign within 20 minutes.`,
  );
}

if (import.meta.main) {
  try {
    const {
      ASC_APP_ID: appId,
      ASC_BETA_GROUP_ID: groupId,
      ASC_ISSUER_ID: issuer,
      ASC_API_KEY_ID: keyId,
      ASC_API_KEY: key,
      IOS_APP_VERSION: appVersion,
      IOS_BUILD_NUMBER: buildNumber,
    } = process.env;
    if (!/^\d+$/.test(appId ?? '') || !guid.test(groupId ?? '')) {
      throw new Error(
        'Set ASC_APP_ID and ASC_BETA_GROUP_ID on the testflight environment.',
      );
    }
    if (
      !guid.test(issuer ?? '') ||
      !/^[A-Z0-9]{10}$/.test(keyId ?? '') ||
      !key
    ) {
      throw new Error(
        'Set the App Store Connect team key, key ID, and issuer ID on the testflight environment.',
      );
    }
    const request = makeRequest({ issuer, keyId, key });
    await checkGroup(request, appId, groupId);
    if (process.argv[2] !== '--check-group') {
      if (
        !/^\d+\.\d+\.\d+$/.test(appVersion ?? '') ||
        !/^\d+(\.\d+){0,2}$/.test(buildNumber ?? '')
      ) {
        throw new Error(
          'Provide the version and build number from the uploaded archive.',
        );
      }
      await assignBuild(request, { appId, groupId, appVersion, buildNumber });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
