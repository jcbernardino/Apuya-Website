// Deterministic geographic K-Means for verified branch points.
(() => {
  "use strict";

  const KM_PER_LAT_DEGREE = 110.574;
  const KM_PER_LNG_DEGREE = 111.32;
  const MAX_ITERATIONS = 100;

  function normalizePoints(input) {
    return (Array.isArray(input) ? input : [])
      .filter((point) => point && String(point.branch || "").trim())
      .map((point) => ({
        branch: String(point.branch).trim(),
        lat: Number(point.lat),
        lng: Number(point.lng),
        address: String(point.address || ""),
        source: String(point.source || ""),
      }))
      .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng) &&
        point.lat >= -90 && point.lat <= 90 && point.lng >= -180 && point.lng <= 180)
      .sort((a, b) => a.branch.localeCompare(b.branch));
  }

  function project(points) {
    const refLat = points.reduce((sum, point) => sum + point.lat, 0) / points.length;
    const refLng = points.reduce((sum, point) => sum + point.lng, 0) / points.length;
    const longitudeScale = KM_PER_LNG_DEGREE * Math.cos(refLat * Math.PI / 180);
    return {
      refLat,
      refLng,
      points: points.map((point) => ({
        ...point,
        x: (point.lng - refLng) * longitudeScale,
        y: (point.lat - refLat) * KM_PER_LAT_DEGREE,
      })),
      longitudeScale,
    };
  }

  function squaredDistance(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  }

  function fitK(projected, k) {
    const points = projected.points;
    const centroids = [points[0]];
    while (centroids.length < k) {
      let farthest = null;
      let farthestDistance = -1;
      points.forEach((point) => {
        const nearest = Math.min(...centroids.map((center) => squaredDistance(point, center)));
        if (nearest > farthestDistance) {
          farthest = point;
          farthestDistance = nearest;
        }
      });
      if (!farthest) break;
      centroids.push(farthest);
    }

    let assignments = [];
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
      assignments = points.map((point) => {
        let closest = 0;
        let distance = squaredDistance(point, centroids[0]);
        for (let index = 1; index < centroids.length; index += 1) {
          const nextDistance = squaredDistance(point, centroids[index]);
          if (nextDistance < distance) {
            closest = index;
            distance = nextDistance;
          }
        }
        return closest;
      });

      const groups = centroids.map(() => []);
      assignments.forEach((assignment, index) => groups[assignment].push(points[index]));
      let moved = false;
      groups.forEach((members, index) => {
        if (!members.length) return;
        const next = {
          x: members.reduce((sum, point) => sum + point.x, 0) / members.length,
          y: members.reduce((sum, point) => sum + point.y, 0) / members.length,
        };
        if (squaredDistance(next, centroids[index]) > 1e-12) moved = true;
        centroids[index] = next;
      });
      if (!moved) break;
    }

    const groups = centroids.map(() => []);
    assignments.forEach((assignment, index) => groups[assignment].push(points[index]));
    return groups.map((members, index) => ({ centroid: centroids[index], members })).filter((group) => group.members.length);
  }

  function silhouette(groups) {
    const groupByPoint = new Map();
    groups.forEach((group, groupIndex) => group.members.forEach((point) => groupByPoint.set(point, groupIndex)));
    let score = 0;
    let count = 0;
    groups.forEach((group, groupIndex) => group.members.forEach((point) => {
      if (group.members.length < 2) return;
      const own = group.members.reduce((sum, other) => sum + Math.sqrt(squaredDistance(point, other)), 0) / (group.members.length - 1);
      let nearest = Infinity;
      groups.forEach((candidate, candidateIndex) => {
        if (candidateIndex === groupIndex || !candidate.members.length) return;
        const average = candidate.members.reduce((sum, other) => sum + Math.sqrt(squaredDistance(point, other)), 0) / candidate.members.length;
        nearest = Math.min(nearest, average);
      });
      const denominator = Math.max(own, nearest);
      if (Number.isFinite(denominator) && denominator > 0) {
        score += (nearest - own) / denominator;
        count += 1;
      }
    }));
    return count ? score / count : 0;
  }

  function chooseClusters(projected, maxClusters) {
    const count = projected.points.length;
    if (count < 3) return fitK(projected, 1);
    const limit = Math.max(1, Math.min(Number(maxClusters) || 5, 5, count - 1));
    let best = fitK(projected, 1);
    let bestScore = 0;
    for (let k = 2; k <= limit; k += 1) {
      const candidate = fitK(projected, k);
      if (candidate.length < 2) continue;
      const score = silhouette(candidate);
      if (score > bestScore + 1e-9) {
        best = candidate;
        bestScore = score;
      }
    }
    return best;
  }

  function cluster(input, options) {
    const points = normalizePoints(input);
    if (!points.length) return [];
    const projected = project(points);
    const groups = chooseClusters(projected, options && options.maxClusters);
    return groups.map((group, index) => {
      const center = group.centroid;
      const members = group.members.map((point) => ({
        branch: point.branch,
        lat: point.lat,
        lng: point.lng,
        address: point.address,
        source: point.source,
      }));
      const avgDistanceKm = members.reduce((sum, point) => {
        const x = (point.lng - projected.refLng) * projected.longitudeScale;
        const y = (point.lat - projected.refLat) * KM_PER_LAT_DEGREE;
        return sum + Math.sqrt(squaredDistance({ x, y }, center));
      }, 0) / members.length;
      return {
        id: "C" + (index + 1),
        group: "Geographic group " + (index + 1),
        branches: members.length,
        centroid: {
          lat: projected.refLat + center.y / KM_PER_LAT_DEGREE,
          lng: projected.refLng + center.x / projected.longitudeScale,
        },
        avgDistanceKm,
        members,
      };
    }).sort((a, b) => a.centroid.lat - b.centroid.lat || a.centroid.lng - b.centroid.lng)
      .map((group, index) => ({ ...group, id: "C" + (index + 1), group: "Geographic group " + (index + 1) }));
  }

  const api = { cluster };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.ApuyaKMeans = api;
})();
