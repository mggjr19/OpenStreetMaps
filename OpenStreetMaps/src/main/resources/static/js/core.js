// core.js – common math/geo/color helpers used across features. 

// rounds a number to 6 decimals to keep values consistent
function round6(x) {
  // make sure x is treated as a number, then move the decimal 6 places to the right
  return Math.round(Number(x) * 1e6) / 1e6; 
  // round to the nearest whole number, then move the decimal 6 places back to the left
}

// calculates distance between two lat/lon points in meters (Haversine)
function haversineMeters(lat1, lon1, lat2, lon2) {
  var R = 6371000;           // radius of Earth in meters (approx value used for Haversine)
  var toRad = Math.PI / 180; // factor to convert degrees to radians
  var dLat = (lat2 - lat1) * toRad; // difference in latitudes, converted to radians
  var dLon = (lon2 - lon1) * toRad; // difference in longitudes, converted to radians
  var s1 = Math.sin(dLat / 2);      // sine of half the latitude difference
  var s2 = Math.sin(dLon / 2);      // sine of half the longitude difference
  // standard Haversine formula to get the "a" value
  var a = s1 * s1 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * s2 * s2;
  // final Haversine distance in meters
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// picks a color based on the surface text
function surfaceColor(surfaceText) {
  var s = "";
  // normalize the input surface text to a simple lowercase trimmed string
  if (surfaceText) {
    s = String(surfaceText).toLowerCase().trim();
  }
  // map known surface types to simple color names
  if (s === "asphalt")  { return "red"; }
  if (s === "concrete") { return "blue"; }
  if (s === "paved")    { return "cyan"; }
  if (s === "gravel")   { return "purple"; }
  if (s === "unpaved")  { return "orange"; }
  if (s === "fine_gravel")  { return "black"; }
  if (s === "grass")  { return "green"; }
  if (s === "metal_grid")  { return "yellow"; }
  if (s === "wood")  { return "lime"; }
  if (s === "dirt" || s === "earth" || s === "ground") { return "brown"; }
  if (s === "compacted"){ return "pink"; }
  // unknown or missing surface ends up as gray
  return "gray";
}

// builds a segment key so A|B equals B|A after rounding
function makeUndirectedSegmentKey(lat1, lon1, lat2, lon2) {
  // create a string for point 1 with rounded coordinates
  var p1 = round6(lat1) + "," + round6(lon1);
  // create a string for point 2 with rounded coordinates
  var p2 = round6(lat2) + "," + round6(lon2);
  // compare the two point strings so the "smaller" one in string order comes first
  if (p1 < p2) {
    // if p1 comes first alphabetically, return "p1|p2"
    return p1 + "|" + p2;
  } else {
    // otherwise return "p2|p1"
    return p2 + "|" + p1;
  }
}

// checks if a Turf point lies inside a buffered area
function pointInsideBufferedArea(pointFeature, bufferedArea) {
  // check single Feature case
  if (bufferedArea && bufferedArea.type === "Feature") {
    // use Turf.js to test if the point is inside this polygon Feature
    return turf.booleanPointInPolygon(pointFeature, bufferedArea);
  }
  // check FeatureCollection case with multiple features
  if (bufferedArea && bufferedArea.type === "FeatureCollection" && Array.isArray(bufferedArea.features)) {
    // loop through each feature in the collection
    for (var i = 0; i < bufferedArea.features.length; i++) {
      // if the point is inside any of the features, return true immediately
      if (turf.booleanPointInPolygon(pointFeature, bufferedArea.features[i])) {
        return true;
      }
    }
    // if the loop finishes with no match, return false
    return false;
  }
  // if no valid bufferedArea is given, default to false
  return false;
}

// Additional general helpers (may be unused)
var EARTH_RADIUS_METERS = 6371000;     // average Earth radius in meters for distance formulas
var DEG_TO_RAD = Math.PI / 180;        // constant to convert degrees to radians
function roundToSix(num) { 
  // helper that rounds a number to six decimal places
  return Math.round(num * 1e6) / 1e6; 
}
function getDistanceMeters(lat1, lon1, lat2, lon2) {
  // convert latitudes to radians once for reuse
  var lat1r = lat1 * DEG_TO_RAD;
  var lat2r = lat2 * DEG_TO_RAD;
  // compute differences in radians
  var dLat  = (lat2 - lat1) * DEG_TO_RAD;
  var dLon  = (lon2 - lon1) * DEG_TO_RAD;
  // precompute sines of half differences
  var sinHalfLat = Math.sin(dLat / 2);
  var sinHalfLon = Math.sin(dLon / 2);
  // Haversine "a" term using the constants above
  var a = sinHalfLat * sinHalfLat +
          Math.cos(lat1r) * Math.cos(lat2r) * sinHalfLon * sinHalfLon;
  // final distance in meters using atan2
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Approximate shortest distance from a lat/lon point to a segment
 * defined by (lat1, lon1) -> (lat2, lon2), in meters.
 * Uses a local planar projection around the point.
 */
function pointToSegmentDistanceMeters(lat, lon, lat1, lon1, lat2, lon2) {
  // convert the main point's latitude to radians for the formulas
  var latRad = lat * DEG_TO_RAD;
  // estimate how many meters one degree of latitude is at this latitude
  var metersPerDegLat = 111132.92 - 559.82 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad);
  // estimate how many meters one degree of longitude is at this latitude
  var metersPerDegLon = 111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad);

  // helper to convert lat/lon into local x/y coordinates (meters) relative to the main point
  function toXY(phi, lambda) {
    return {
      // horizontal axis: difference in longitude scaled to meters
      x: (lambda - lon) * metersPerDegLon,
      // vertical axis: difference in latitude scaled to meters
      y: (phi - lat) * metersPerDegLat
    };
  }

  // treat the main point as the origin in local coordinates
  var p = { x: 0, y: 0 }; 
  // convert segment start to local x/y
  var a = toXY(lat1, lon1);
  // convert segment end to local x/y
  var b = toXY(lat2, lon2);
  // difference in x and y between the two segment endpoints
  var dx = b.x - a.x;
  var dy = b.y - a.y;

  // degenerate case: start and end are exactly the same point
  if (dx === 0 && dy === 0) {
    // distance from p to this single point
    var dxp = p.x - a.x;
    var dyp = p.y - a.y;
    return Math.sqrt(dxp * dxp + dyp * dyp);
  }

  // project vector from a to p onto the segment vector (a -> b)
  var t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);

  // if projection falls before point a, closest point is a
  if (t <= 0) {
    var dx0 = p.x - a.x;
    var dy0 = p.y - a.y;
    return Math.sqrt(dx0 * dx0 + dy0 * dy0);
  }
  // if projection falls after point b, closest point is b
  if (t >= 1) {
    var dx1 = p.x - b.x;
    var dy1 = p.y - b.y;
    return Math.sqrt(dx1 * dx1 + dy1 * dy1);
  }

  // otherwise, the closest point lies somewhere in the middle of segment a-b
  var projX = a.x + t * dx;    // x-coordinate of the projected closest point
  var projY = a.y + t * dy;    // y-coordinate of the projected closest point
  var dpx = p.x - projX;       // x difference between p and the projection
  var dpy = p.y - projY;       // y difference between p and the projection
  // Euclidean distance from p to the projected point on the segment
  return Math.sqrt(dpx * dpx + dpy * dpy);
}

// References: ChatGPT, https://www.movable-type.co.uk/scripts/latlong.html, https://en.wikipedia.org/wiki/Haversine_formula,
// https://turfjs.org/docs/#booleanPointInPolygon, https://geojson.org/, 
// https://wiki.openstreetmap.org/wiki/Key:surface, https://wiki.openstreetmap.org/wiki/Map_Features#Surface,
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math
