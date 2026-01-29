/* =========================================================================== 
   pickups.js – Excel upload, plot, toggle, Link Mode selection, preview line,
   dragging + save to Excel + show School Name in pickup tooltips +
   color-coded pickup markers by school.
   =========================================================================== */

// global flag that controls whether “select all pickups on same segment” is active
window.segmentSelectionEnabled = false;
   
// holds all pickup rows loaded from the Excel or CSV file
let pickupRows = []; // this will store the loaded rows

// ===== A safe layer reference if not defined somewhere else =====
// reuse the existing pickupMarkersLayer if it exists, otherwise create a new Leaflet layer group and add it to the map
window.pickupMarkersLayer = window.pickupMarkersLayer || L.layerGroup().addTo(map);

/* ----------------------------------------------------------------------------
   Colored marker setup 
   - use the "leaflet-color-markers" icon set hosted on GitHub.
   - Same school name = same color every time.
---------------------------------------------------------------------------- */

// base URL for colored marker icons
const MARKER_BASE = "https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/";
// URL for the shared marker shadow image
const MARKER_SHADOW = MARKER_BASE + "marker-shadow.png";

// a palette of colors for school related markers
// each school name is mapped to one of these color names
const SCHOOL_COLORS = ["blue", "green", "orange", "gold", "violet", "grey", "black", "yellow"];

// object that will hold Leaflet icon objects keyed by color name
const colorIcons = {};

// helper function to build a Leaflet icon object for a specific color
function makeColorIcon(colorName) {
  return new L.Icon({
    // colored icon URL is built using the base path plus the color name
    iconUrl: MARKER_BASE + "marker-icon-" + colorName + ".png",
    // shared shadow image
    shadowUrl: MARKER_SHADOW,
    // size of the icon in pixels
    iconSize: [25, 41],
    // anchor point of the icon relative to its position
    iconAnchor: [12, 41],
    // anchor point for the tooltip/popup
    popupAnchor: [1, -34],
    // size of the shadow image
    shadowSize: [41, 41]
  });
}

// loop through all defined color names and build an icon for each one
for (var i = 0; i < SCHOOL_COLORS.length; i++) {
  var c = SCHOOL_COLORS[i];              // current color name
  colorIcons[c] = makeColorIcon(c);      // store the created icon under that key
}

// map each school name to a color string from SCHOOL_COLORS
// keys are normalized school names, values are color strings
const schoolColorMap = {}; 

// index that moves through SCHOOL_COLORS to assign the next color
let nextColorIndex = 0;

// returns a Leaflet icon for a given school name, assigning a color if needed
function getIconForSchool(schoolName) {
  // build a normalized key from the school name, or use “Unassigned” if missing
  const key = (schoolName || "Unassigned").toString().trim().toLowerCase();

  // if this school has no color yet, pick the next one from SCHOOL_COLORS
  if (!schoolColorMap[key]) {
    // pick next color in the list
    const chosenColor = SCHOOL_COLORS[nextColorIndex % SCHOOL_COLORS.length];
    // store the mapping for future lookups
    schoolColorMap[key] = chosenColor;
    // move index forward so the next new school gets a different color
    nextColorIndex++;
  }

  // look up the color name for this school
  const colorName = schoolColorMap[key];
  // return the matching icon, or default to blue if something went wrong
  return colorIcons[colorName] || colorIcons["blue"];
}

/* ----------------------------------------------------------------------------
   legend on the map so users can see which color belongs to which school
---------------------------------------------------------------------------- */

// rebuilds the floating legend that shows which color icon belongs to which school
function updateSchoolColorLegend() {
  // remove any old legend first so there is only one at a time
  var existing = document.getElementById("pickup-school-legend");
  if (existing) existing.remove();

  // gather unique school names from current pickupRows
  const seen = {};            // tracks which normalized names have been seen
  const schoolsList = [];     // list of display names in original case

  // walk through all pickup rows and collect each unique school name
  for (var i = 0; i < pickupRows.length; i++) {
    var nm = (pickupRows[i]["School Name"] || pickupRows[i].schoolName || "Unassigned").toString();
    const key = nm.trim().toLowerCase();    // normalized key
    if (!seen[key]) {
      seen[key] = true;                     // mark as seen
      schoolsList.push(nm);                 // keep the original string for display
    }
  }

  // if there are no schools in the pickups, skip drawing a legend
  if (schoolsList.length === 0) return;

  // build a floating box for the legend
  const box = document.createElement("div");
  box.id = "pickup-school-legend";

  // basic styling for the legend box
  box.style.position = "fixed"; // fixed so it tracks viewport like the route box
  box.style.zIndex = "1300";
  box.style.background = "white";
  box.style.padding = "6px 8px";
  box.style.border = "1px solid #aaa";
  box.style.borderRadius = "6px";
  box.style.fontFamily = "Arial";
  box.style.fontSize = "12px";
  box.style.maxWidth = "260px";

  // try to place it right next to the "Pickup Routes" box in the top middle
  const routeBox = document.getElementById("linkmode-route-box");
  if (routeBox) {
    // get the screen position of the route box
    const rect = routeBox.getBoundingClientRect();

    // put the legend to the right side of that box
    box.style.top = rect.top + "px";
    box.style.left = (rect.right + 10) + "px"; // small gap of 10px
  } else {
    // fallback: center it near the top of the screen
    box.style.top = "60px";          // a bit lower than very top
    box.style.left = "50%";
    box.style.transform = "translateX(-50%)";
  }

  // title row with a little Hide/Show button
  const title = document.createElement("div");
  title.style.fontWeight = "bold";
  title.style.marginBottom = "4px";
  title.style.display = "flex";
  title.style.alignItems = "center";
  title.style.justifyContent = "space-between";

  // label text for the legend title
  const titleTextSpan = document.createElement("span");
  titleTextSpan.textContent = "Pickup colors by school";

  // this div holds the actual legend rows so they can be collapsed/expanded
  const contentDiv = document.createElement("div");
  contentDiv.id = "pickup-school-legend-content";
  contentDiv.style.marginTop = "4px";
  contentDiv.style.display = "block"; // start expanded

  // small button that toggles the content between hidden and visible
  const hideBtn = document.createElement("button");
  hideBtn.textContent = "Hide";
  hideBtn.style.fontSize = "11px";
  hideBtn.style.marginLeft = "8px";
  hideBtn.onclick = function () {
    // toggle between collapsed and expanded
    if (contentDiv.style.display === "none") {
      contentDiv.style.display = "block";
      hideBtn.textContent = "Hide";
    } else {
      contentDiv.style.display = "none";
      hideBtn.textContent = "Show";
    }
  };

  // assemble the title section
  title.appendChild(titleTextSpan);
  title.appendChild(hideBtn);
  box.appendChild(title);
  box.appendChild(contentDiv); // legend rows go inside here

  // list: (icon image) School Name
  for (var j = 0; j < schoolsList.length; j++) {
    var schoolName = schoolsList[j];   // original display name

    // container for one legend entry
    var li = document.createElement("div");
    li.style.display = "flex";
    li.style.alignItems = "center";
    li.style.gap = "6px";
    li.style.margin = "2px 0";

    // tiny icon showing the same color used on the map
    var img = document.createElement("img");
    // use the same icon image as the marker 
    var tmpIcon = getIconForSchool(schoolName);
    img.src = tmpIcon.options.iconUrl;
    img.width = 12;
    img.height = 19;
    img.style.display = "inline-block";

    // text label for the school name
    var label = document.createElement("span");
    label.textContent = schoolName;

    // assemble the legend row
    li.appendChild(img);
    li.appendChild(label);
    contentDiv.appendChild(li); // add rows into the collapsible content
  }

  // finally attach the legend box to the document body
  document.body.appendChild(box);
}

/* ----------------------------------------------------------------------------
   helper: associate pickups with schools
   - If the row already has "School Name", keep it.
   - If not, pick the nearest school marker by squared distance.
   -  also copy to row.schoolName 
---------------------------------------------------------------------------- */

// assigns a school to each pickup row using the closest school marker when needed
function associateAllPickupsToNearestSchool() {
  // bail out if no pickup data
  if (!Array.isArray(pickupRows) || pickupRows.length === 0) return;
  // bail out if there are no school markers to compare to
  if (!Array.isArray(schoolMarkers) || schoolMarkers.length === 0) return;

  // helper function that finds the nearest school marker for a given coordinate
  function nearestSchoolFor(lat, lon) {
    let best = null;          // best matching marker
    let bestD2 = Infinity;    // best squared distance so far

    // loop over each school marker and compute a rough squared distance
    for (const m of schoolMarkers) {
      const mlat = parseFloat(m.schoolLat);
      const mlon = parseFloat(m.schoolLon);
      // skip markers with invalid coordinates
      if (isNaN(mlat) || isNaN(mlon)) continue;
      const dx = lat - mlat;
      const dy = lon - mlon;
      const d2 = dx * dx + dy * dy;
      // keep track of the closest one
      if (d2 < bestD2) { bestD2 = d2; best = m; }
    }
    // return the nearest marker (or null)
    return best;
  }

  // loop over every pickup row and assign a school name where needed
  for (const r of pickupRows) {
    const lat = parseFloat(r.Latitude || r.latutude);
    const lon = parseFloat(r.Longitude || r.longitude);
    // skip rows that have invalid coordinates
    if (isNaN(lat) || isNaN(lon)) continue;

    // start from any existing school name on the row
    let chosenName = (r["School Name"] || r.schoolName || "").toString().trim();
    if (!chosenName) {
      // if none is present, find the nearest school marker
      const m = nearestSchoolFor(lat, lon);
      // if the marker has a schoolName field, use it
      if (m && m.schoolName) chosenName = m.schoolName;
    }

    // store a normalized schoolName field for code that expects it
    r.schoolName = chosenName;
    // also keep the "School Name" Excel-style column in sync
    r["School Name"] = chosenName; // persists on save
  }
}

/* ----------------------------------------------------------------------------
   Tooltip refresher (keeps hover text in sync after assigning school names
   and segment assignment).
---------------------------------------------------------------------------- */

// rebuilds all pickup marker tooltips using the current row data
function refreshPickupTooltips() {
  // if there is no markers layer, nothing to do
  if (!pickupMarkersLayer) return;

  // loop over every layer inside the pickupMarkersLayer group
  pickupMarkersLayer.eachLayer(function (layer) {
    // only handle Leaflet Marker instances
    if (!(layer instanceof L.Marker)) return;

    // each pickup marker stores a reference to its data row
    const r = layer._pickupRowRef;
    if (!r) return;

    // pull out the stored coordinates (support both spellings)
    const lat = parseFloat(r.latutude || r.Latitude);
    const lon = parseFloat(r.longitude || r.Longitude);

    // pick a display label from multiple possible fields
    const label = (r['Pickup Point Name'] || r.name || "Unnamed").toString();
    // pick the school name or mark as Unassigned
    const school = (r['School Name'] || r.schoolName || "Unassigned").toString();
    // parse the demand (student count), with a safe default of 0
    const demand = parseInt(r.demand || r.Demand || 0) || 0;

    // segment info for this pickup, if assigned
    const segId = r["Road Segment Id"] || "";
    const segName = r["Road Segment Name"] || "";

    // build the base tooltip text with label, coordinate, school, and student count
    let tooltipText =
      `${label}\n` +
      `(${isNaN(lat) ? '' : lat.toFixed(4)}, ${isNaN(lon) ? '' : lon.toFixed(4)})\n` +
      `School: ${school}\n` +
      `Students: ${demand}`;

    // if this row has segment information, append an extra line
    if (segId) {
      tooltipText += `\nSegment: ${segId}${segName ? " (" + segName + ")" : ""}`;
    }

    // remove any old tooltip binding to avoid duplicates or stale text
    try { if (layer.getTooltip()) layer.unbindTooltip(); } catch (e) {}

    // bind a fresh tooltip with the new text
    layer.bindTooltip(
      tooltipText,
      { permanent: false, direction: "top" }
    );
  });
}

/* ----------------------------------------------------------------------------
   Hook for schools.js to call when school markers are ready
---------------------------------------------------------------------------- */

// global function that can be called once school markers have been loaded
window.refreshPickupSchoolLinks = function () {
  // only proceed if there is at least one school marker
  if (Array.isArray(schoolMarkers) && schoolMarkers.length > 0) {
    // link pickups to nearest schools
    associateAllPickupsToNearestSchool();
    // refresh marker tooltips to show updated school names and segments
    refreshPickupTooltips();
    // refresh legend so colors map correctly to the final school list
    updateSchoolColorLegend(); // keep legend in sync
    console.log("[Pickups] Re-linked pickups to schools and refreshed tooltips/colors.");
  }
};

/* ----------------------------------------------------------------------------
   File upload setup for pickups (xlsx/xls/csv)
---------------------------------------------------------------------------- */

// sets up a hidden file input that lets the user upload pickup Excel/CSV files
function setupPickupUpload() {
  // create an <input type="file"> element
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  // accept Excel and CSV formats
  fileInput.accept = ".xlsx,.xls,.csv";
  // position it in the top-right corner of the page
  fileInput.style.position = "absolute";
  fileInput.style.zIndex = "1000";
  fileInput.style.top = "10px";
  fileInput.style.right = "10px";
  // attach it to the document body
  document.body.appendChild(fileInput);

  // async handler that runs when a file is chosen
  fileInput.onchange = async function () {
    // get the first selected file
    const excelFile = fileInput.files[0];
    if (!excelFile) return;

    try {
      // read the file into an ArrayBuffer
      const arrayBuf = await excelFile.arrayBuffer();
      // parse it into a workbook using SheetJS
      const workbook = XLSX.read(arrayBuf, { type: "array" });
      // grab the first sheet in the workbook
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      // convert the sheet into an array of row objects
      pickupRows = XLSX.utils.sheet_to_json(sheet);

      // if the sheet had no rows, alert the user
      if (!pickupRows.length) {
        alert("Excel is empty");
        return;
      }

      console.log("Loaded pickup rows:", pickupRows);

      // handle the newly loaded pickup rows (markers, tooltips, etc.)
      handlePickupRowsAfterUpload();

      // Draw blue line (preview order)
      // Build an ordered list of coordinates from the pickup rows
      const pickupCoords = pickupRows
        .map(row => {
          const lat = parseFloat(row.Latitude);
          const lon = parseFloat(row.Longitude);
          // return coordinate pair only when both are valid numbers
          return !isNaN(lat) && !isNaN(lon) ? [lat, lon] : null;
        })
        // filter out any null entries created above
        .filter(coord => coord !== null);

      // if there is more than one valid pickup coordinate, draw a polyline
      if (pickupCoords.length > 1) {
        const pickupRoute = L.polyline(pickupCoords, { color: 'blue', weight: 4, opacity: 0.7, smoothFactor: 1 }).addTo(map);
        // zoom map so the entire route is visible
        map.fitBounds(pickupRoute.getBounds());
      } else {
        console.warn("No valid pickup coordinates found for route.");
      }

      // LRM route (optional visual summary)
      // Create a list of Leaflet waypoints for routing
      const waypoints = pickupRows
        .map(row => {
          const lat = parseFloat(row.Latitude);
          const lon = parseFloat(row.Longitude);
          // only create a waypoint when coordinates are valid
          return !isNaN(lat) && !isNaN(lon) ? L.latLng(lat, lon) : null;
        })
        .filter(wp => wp !== null);

      // if there is a valid sequence, call Leaflet Routing Machine
      if (waypoints.length > 1) {
        // remove any existing routing control to avoid overlapping routes
        if (routingControl) { map.removeControl(routingControl); }

        // create a new routing control with the given waypoints
        routingControl = L.Routing.control({
          waypoints: waypoints,
          routeWhileDragging: false,
          show: false,
          addWaypoints: false,
          lineOptions: { styles: [{ color: 'blue', weight: 4 }] },
          createMarker: () => null // do not add extra routing markers on the map
        }).addTo(map);

        // when routes are found, log distance and the optimized order
        routingControl.on('routesfound', function (e) {
          const route = e.routes[0];
          const distanceMeters = route.summary.totalDistance;
          const distanceMiles = (distanceMeters / 1609.34).toFixed(2);
          console.log(`Total route distance: ${distanceMiles} miles`);

          // use the route waypoints to infer the optimized order
          const orderedWaypoints = route.waypoints.map(wp => wp.latLng);
          console.log("Optimized visit order:", orderedWaypoints);

          // try to match each optimized waypoint back to an original row
          const orderedPickupRows = orderedWaypoints.map(wp => {
            const lat = wp.lat, lon = wp.lng;
            return pickupRows.find(row => {
              const rLat = parseFloat(row.Latitude);
              const rLon = parseFloat(row.Longitude);
              return Math.abs(rLat - lat) < 0.0001 && Math.abs(rLon - lon) < 0.0001;
            });
          });
          console.log("Pickup points in visit order:", orderedPickupRows);

          // create a small info box on the map showing route distance
          const distanceBox = L.control({ position: 'bottomleft' });
          distanceBox.onAdd = function () {
            const div = L.DomUtil.create('div');
            div.style.background = 'white';
            div.style.padding = '6px';
            div.style.border = '1px solid #ccc';
            div.style.borderRadius = '4px';
            div.style.fontFamily = 'Arial';
            div.innerHTML = `<strong>Route Distance:</strong> ${distanceMiles} miles`;
            return div;
          };
          distanceBox.addTo(map);
        });
      }
    } catch (err) {
      // log any errors and show a simple alert if reading fails
      console.error("Could not read Excel file.", err);
      alert("Could not read Excel file.");
    }
  };
}

// immediately call the function to set up the upload input when this script runs
setupPickupUpload();

/* ----------------------------------------------------------------------------
   After  load pickups,  place markers and wire up Link Mode clicks.
   also color the markers by school and include School Name in tooltip.
---------------------------------------------------------------------------- */

// called after pickupRows has been loaded from Excel to place markers on the map
function handlePickupRowsAfterUpload() {
  // if for some reason pickupRows is empty, print a warning and bail
  if (!pickupRows || !pickupRows.length) {
    console.warn("No pickup rows loaded");
    return;
  }

  // Assign a School Name to each pickup using existing values or nearest school marker
  associateAllPickupsToNearestSchool();

  // NEW: if road segments are already loaded, attach them now
  // so tooltips can show segment as soon as pickups appear.
  if (typeof districtRoadSegments !== "undefined" &&
      districtRoadSegments &&
      Object.keys(districtRoadSegments).length > 0 &&
      typeof assignSegmentsToPickups === "function") {
    // when segment data is ready, tag each pickup with its nearest road segment
    assignSegmentsToPickups();
  }

  // remove any existing pickup markers from the layer
  pickupMarkersLayer.clearLayers();

  // loop through each pickup data row and create a marker for it
  pickupRows.forEach((row) => {
    // ensure each row has a schoolName field for lookups later
    row.schoolName = row['School Name'] || row.school || row.schoolName || "Unassigned";

    // parse latitude/longitude from either spelling
    const lat = parseFloat(row.latutude || row.Latitude);
    const lon = parseFloat(row.longitude || row.Longitude);
    // if coordinates are invalid, skip this row
    if (isNaN(lat) || isNaN(lon)) return;

    // build a human-readable label from several possible fields
    const label = (row['Pickup Point Name'] || row.name || "Unnamed").toString();
    // school display name
    const school = (row['School Name'] || row.schoolName || "Unassigned").toString();
    // demand (student count) for this pickup
    const demand = parseInt(row.demand || row.Demand || 0) || 0;

    // === use a color icon based on the school name ===
    const marker = L.marker([lat, lon], { icon: getIconForSchool(school) })
      .bindTooltip(
        // initial tooltip text with label, coordinates, school, and student count
        `${label}\n(${lat.toFixed(4)}, ${lon.toFixed(4)})\nSchool: ${school}\nStudents: ${demand}`,
        { permanent: false, direction: "top" }
      );

    // keep a link to the data row so refreshPickupTooltips() can rebuild hover text later
    marker._pickupRowRef = row;

    // ===== Link Mode click =====
    // when this marker is clicked in Link Mode, call the custom handler
    marker.on("click", () => {
      handlePickupClickWithSegmentSelection(row);
    });

    // add the marker to the pickup markers layer group
    pickupMarkersLayer.addLayer(marker);
  });

  // ensure tooltips use the common builder (with segment info if present)
  refreshPickupTooltips();

  console.log("Pickup rows plotted:", pickupRows.length);

  // rebuild any feature buttons if that helper exists
  if (typeof buildFeatureButtons === "function") buildFeatureButtons();
  // pickup markers toggle is now inside the "Pickup Points Tools" box
  createSegmentSelectionToggle();

  // keep the color legend updated for the schools present in pickups
  updateSchoolColorLegend();

  // IMPORTANT: wire drag markers immediately after pickups are drawn
  if (typeof collectPickupMarkersFromMap === "function") {
    collectPickupMarkersFromMap();
  }

  // If schools weren't loaded yet, try a couple of retries so tooltips/colors get real school names.
  if (!Array.isArray(schoolMarkers) || schoolMarkers.length === 0) {
    let tries = 0, max = 10;
    const t = setInterval(function () {
      tries++;
      if (Array.isArray(schoolMarkers) && schoolMarkers.length > 0) {
        // once schoolMarkers shows up, clear the timer and refresh the links
        clearInterval(t);
        window.refreshPickupSchoolLinks(); // will refresh tooltips and legend too
      } else if (tries >= max) {
        // if school markers still are not ready after several retries, stop trying
        clearInterval(t);
        console.warn("[Pickups] No school markers found after waiting; tooltips may show 'Unassigned'.");
      }
    }, 500); // check every half second
  }
}

/* ----------------------------------------------------------------------------
   Enrichment (Mapbox + Overpass) with a progress bar 
---------------------------------------------------------------------------- */

// enriches pickup rows with nearby road information and exports a new Excel file
async function enrichPickupPointsWithRoadInfo() {
  // Overpass endpoint for fetching OpenStreetMap road data
  const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
  // Mapbox API key for reverse geocoding
  const MAPBOX_KEY = "pk.b4a2cc1a2c29eb181336bddba6584e09"; 
  // cache object to avoid repeated geocoding for the same coordinate
  const cache = {};

  // try to find an existing progress bar on the page
  let progress = document.getElementById("progressBar");
  if (!progress) {
    // if no progress bar exists, build a new container
    progress = document.createElement("div");
    progress.id = "progressBar";
    progress.style.position = "absolute";
    progress.style.bottom = "10px";
    progress.style.left = "10px";
    progress.style.width = "300px";
    progress.style.height = "25px";
    progress.style.background = "#ddd";
    progress.style.border = "1px solid #999";
    progress.style.zIndex = "2000";
    progress.style.borderRadius = "6px";
    progress.style.font = "12px Arial";
    progress.style.overflow = "hidden";
    document.body.appendChild(progress);

    // inner bar that shows incremental progress and text
    const bar = document.createElement("div");
    bar.id = "barInner";
    bar.style.height = "100%";
    bar.style.width = "0%";
    bar.style.background = "#4caf50";
    bar.style.transition = "width 0.2s";
    bar.style.textAlign = "center";
    bar.style.color = "white";
    bar.style.lineHeight = "25px";
    bar.style.fontWeight = "bold";
    progress.appendChild(bar);
  }

  // get a handle to the inner bar that will animate
  const bar = document.getElementById("barInner");
  // small helper to update the width and label of the progress bar
  const updateBar = (pct, msg) => { bar.style.width = pct + "%"; bar.textContent = msg; };
  updateBar(0, "Starting enrichment...");

  // extract all valid latitudes and longitudes from pickupRows
  const lats = pickupRows.map(r => parseFloat(r.Latitude || r.latutude)).filter(v => !isNaN(v));
  const lons = pickupRows.map(r => parseFloat(r.Longitude || r.longitude)).filter(v => !isNaN(v));

  // if there are no valid coordinates, there is nothing to enrich
  if (!lats.length || !lons.length) {
    alert("No valid coordinates in Excel");
    progress.remove();
    return;
  }

  // compute the bounding box around all pickup coordinates
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLon = Math.min(...lons), maxLon = Math.max(...lons);

  // start Overpass fetch to pull regional road data
  updateBar(5, "Fetching regional roads...");
  let allRoads = [];
  try {
    // Overpass QL query that fetches all highway ways in the bounding box
    const overpassQuery = `
      [out:json][timeout:90];
      (
        way["highway"](${minLat},${minLon},${maxLat},${maxLon});
      );
      out tags center;
    `;
    // POST the query to the Overpass API
    const overResp = await fetch(OVERPASS_URL, { method: "POST", body: overpassQuery });
    const overData = await overResp.json();
    // store the returned elements as the road list
    if (overData.elements) allRoads = overData.elements;
    console.log("Fetched roads:", allRoads.length);
    updateBar(10, `Fetched ${allRoads.length} roads`);
  } catch (e) {
    // if Overpass fails, log the error and note that enrichment will still try to continue
    console.error("Overpass fetch failed:", e);
    updateBar(10, "Overpass failed, continuing...");
  }

  // helper that finds the nearest road center for a given lat/lon
  function findNearestRoad(lat, lon) {
    let best = null, bestDist = Infinity;

    for (const r of allRoads) {
      // skip entries that do not have a central coordinate
      if (!r.center) continue;
      const dx = lat - r.center.lat;
      const dy = lon - r.center.lon;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDist) { bestDist = d2; best = r; }
    }
    return best;
  }

  // counter for how many pickup rows have been processed
  let processed = 0;

  // loop through each pickup row and attach road-related fields
  for (const row of pickupRows) {
    const lat = parseFloat(row.Latitude || row.latutude);
    const lon = parseFloat(row.Longitude || row.longitude);
    // skip rows that do not have valid coordinates
    if (isNaN(lat) || isNaN(lon)) continue;

    // build a short cache key for this coordinate rounded to 4 decimals
    const key = lat.toFixed(4) + "," + lon.toFixed(4);
    // if this location was processed before, merge cached info and skip heavy work
    if (cache[key]) { Object.assign(row, cache[key]); continue; }

    // structure that will hold all enrichment data for this row
    const info = {
      "Road No.": "", "Road Segm": "", "Road Nam": "",
      highway: "", surface: "", lanes: "", maxspeed: "", oneway: "",
      city: "", state: "", zip: ""
    };

    // find the nearest road by center point
    const nearest = findNearestRoad(lat, lon);
    if (nearest && nearest.tags) {
      // copy tags such as road name, reference number, and attributes
      info["Road Nam"] = nearest.tags.name || "";
      info["Road No."] = nearest.tags.ref || "";
      info.highway = nearest.tags.highway || "";
      info.surface = nearest.tags.surface || "";
      info.lanes = nearest.tags.lanes || "";
      info.maxspeed = nearest.tags.maxspeed || "";
      info.oneway = nearest.tags.oneway || "";
    }

    // also look for roads within a small radius to guess a simple intersection name
    const nearby = allRoads.filter(r => r.center && Math.hypot(lat - r.center.lat, lon - r.center.lon) < 0.002);
    if (nearby.length > 1) {
      const names = nearby.map(r => r.tags && (r.tags.name || r.tags.ref)).filter(Boolean);
      if (names.length >= 2) info["Road Segm"] = `${names[0]} & ${names[1]}`;
    }

    // if no road name came from Overpass, try a Mapbox reverse geocode lookup
    if (!info["Road Nam"]) {
      try {
        // construct the Mapbox reverse geocoding URL with lon,lat
        const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lon},${lat}.json?access_token=${MAPBOX_KEY}`;
        const resp = await fetch(url);
        if (resp.ok) {
          const data = await resp.json();
          if (data.features?.length) {
            // try to find a feature that is classified as a street
            const street = data.features.find(f => f.place_type.includes("street"));
            if (street) info["Road Nam"] = street.text;
            // grab context elements for city, state, and zip
            const ctx = data.features[0].context || [];
            info.city = ctx.find(c => c.id.startsWith("place"))?.text || "";
            info.state = ctx.find(c => c.id.startsWith("region"))?.text || "";
            info.zip = ctx.find(c => c.id.startsWith("postcode"))?.text || "";
          }
        }
      } catch (e) {
        console.warn("Mapbox reverse geocode failed:", e);
      }
    }

    // attach all gathered info to the row
    Object.assign(row, info);
    // store in cache for the rounded coordinate
    cache[key] = info;
    processed++;

    // update progress bar based on number of processed rows
    const pct = Math.round((processed / pickupRows.length) * 100);
    updateBar(pct, `Processing ${processed}/${pickupRows.length}`);
  }

  // final phase: build and download the enriched Excel file
  updateBar(99, "Generating Excel...");
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(pickupRows);
  XLSX.utils.book_append_sheet(wb, ws, "Pickups");
  XLSX.writeFile(wb, "pickup_points_with_roads.xlsx");
  updateBar(100, "Done! Exported Excel.");

  // remove the progress bar after a short delay
  setTimeout(() => progress.remove(), 3000);
}

/* ----------------------------------------------------------------------------
   Drag and Drop Pickup Markers 
---------------------------------------------------------------------------- */

// array that holds references to markers that can be dragged
var pickupDraggableMarkers = [];

// flag that tells whether pickup marker dragging is currently enabled
var isPickupDraggingEnabled = false;

// NOTE: kept for compatibility, but no longer used for wiring drag;
// mapping is now done via marker._pickupRowRef to avoid coordinate drift.
function findPickupRowIndexByCoordinates(markerLat, markerLon) {
  for (var i = 0; i < pickupRows.length; i++) {
    var currentRow = pickupRows[i];
    var rowLat = parseFloat(currentRow.Latitude || currentRow.latutude);
    var rowLon = parseFloat(currentRow.Longitude || currentRow.longitude);
    if (isNaN(rowLat) || isNaN(rowLon)) continue;
    if (Math.abs(rowLat - markerLat) < 0.0001 && Math.abs(rowLon - markerLon) < 0.0001) {
      return i;
    }
  }
  return -1;
}

// walks over all pickup markers and stores them in pickupDraggableMarkers
// IMPORTANT: this now uses the marker's row reference instead of coordinate matching
function collectPickupMarkersFromMap() {
  pickupDraggableMarkers = [];
  if (!pickupMarkersLayer) return;

  pickupMarkersLayer.eachLayer(function (layer) {
    if (!(layer instanceof L.Marker)) return;

    // skip school markers if redIcon is defined and this marker uses it
    if (typeof redIcon !== "undefined" && layer.options && layer.options.icon === redIcon) return;

    // prefer the row reference stored on the marker
    var rowRef = layer._pickupRowRef;
    if (!rowRef) return;

    var rowIndex = pickupRows.indexOf(rowRef);
    if (rowIndex === -1) return;

    layer._pickupRowIndex = rowIndex;
    pickupDraggableMarkers.push(layer);
  });

  // start with dragging disabled until the user turns it on
  setPickupMarkerDragging(false);
}

// enables or disables dragging for all collected pickup markers
function setPickupMarkerDragging(turnOn) {
  // remember if dragging is on or off
  isPickupDraggingEnabled = turnOn;

  // loop over all pickup markers collected earlier
  for (var i = 0; i < pickupDraggableMarkers.length; i++) {
    var currentMarker = pickupDraggableMarkers[i];

    // if this marker supports dragging, turn it on or off
    if (currentMarker.dragging) {
      if (turnOn) {
        currentMarker.dragging.enable();
      } else {
        currentMarker.dragging.disable();
      }
    }

    // remove any old dragend handler so multiple handlers do not stack up
    currentMarker.off("dragend");

    // if dragging is enabled, attach a new dragend handler
    if (turnOn) {
      currentMarker.on("dragend", function (event) {
        // this marker was moved by a drag operation
        var movedMarker = event.target;
        // new marker coordinate from the map
        var newPosition = movedMarker.getLatLng();
        // row index attached earlier in collectPickupMarkersFromMap
        var rowIndex = movedMarker._pickupRowIndex;

        // make sure this marker is linked to a valid pickup row
        if (typeof rowIndex === "number" &&
            rowIndex >= 0 &&
            rowIndex < pickupRows.length) {

          // update the pickup row with the new coordinates
          pickupRows[rowIndex].Latitude  = newPosition.lat;
          pickupRows[rowIndex].Longitude = newPosition.lng;
          // keep the alternate field names in sync as well
          pickupRows[rowIndex].latutude  = newPosition.lat;  // keep both spellings in sync
          pickupRows[rowIndex].longitude = newPosition.lng;

          // if there are road segments loaded, re-run the segment matching
          // so this moved pickup is associated with the nearest road segment
          if (typeof districtRoadSegments !== "undefined" &&
              districtRoadSegments &&
              Object.keys(districtRoadSegments).length > 0 &&
              typeof assignSegmentsToPickups === "function") {

            // run the existing function that attaches segment info to each pickup
            assignSegmentsToPickups();
          }

          // ALWAYS update hover tooltips so coords + segment are up to date
          if (typeof refreshPickupTooltips === "function") {
            refreshPickupTooltips();
          }

          // grab the updated segment id for JUST this row (for the popup)
          var rowData = pickupRows[rowIndex];
          var segId   = rowData["Road Segment Id"] || "none";
          var segName = rowData["Road Segment Name"] || "";

          // simple text about the segment association
          var segmentInfo = "Segment Id: " + segId;
          if (segName) {
            segmentInfo += " (" + segName + ")";
          }

          // show a popup on the moved marker with the new coordinates and segment info
          movedMarker
            .bindPopup(
              "Pickup moved to: " +
              newPosition.lat.toFixed(6) + ", " +
              newPosition.lng.toFixed(6) +
              "<br>" + segmentInfo
            )
            .openPopup();
        }
      });
    }
  }

  // update the button text so it reflects the current mode
  var toggleButton = document.getElementById("pickup-drag-toggle-button");
  if (toggleButton) {
    toggleButton.innerText = turnOn ? "Disable Drag" : "Enable Drag";
  }
}

// exports the current pickupRows array back out to an Excel spreadsheet
function savePickupRowsToExcel() {
  // guard clause if nothing is loaded
  if (!pickupRows || pickupRows.length === 0) {
    alert("No pickup data to save.");
    return;
  }
  // create a new workbook
  var workbook = XLSX.utils.book_new();
  // convert the pickupRows array of objects into a sheet
  var worksheet = XLSX.utils.json_to_sheet(pickupRows);
  // attach the sheet to the workbook with a friendly name
  XLSX.utils.book_append_sheet(workbook, worksheet, "UpdatedPickups");
  // trigger a file download with a descriptive filename
  XLSX.writeFile(workbook, "updated pickup points.xlsx");
  alert("Export complete: updated_pickup_points.xlsx");
}

/* ----------------------------------------------------------------------------
   NEW: Attach unique road segment IDs to each pickup and export
   ---------------------------------------------------------------------------- */

/**
 * For each pickup row, find the nearest district road segment (from segments.js)
 * and attach segment info to the row. Returns true if successful.
 */

// main function that walks each pickup and tries to attach a closest segment
function assignSegmentsToPickups() {
  // bail out if there is no pickup data
  if (!pickupRows || pickupRows.length === 0) {
    alert("No pickup data loaded.");
    return false;
  }

  // districtRoadSegments is created in segments.js after running the
  // "Export Road Segments for District" feature.
  if (typeof districtRoadSegments === "undefined" || !districtRoadSegments) {
    alert(
      "No district road segments are loaded yet.\n\n" +
      "Run \"Export Road Segments for District\" first so segments are available."
    );
    return false;
  }

  // grab all keys for the dictionary of segments
  var keys = Object.keys(districtRoadSegments);
  if (!keys.length) {
    alert(
      "districtRoadSegments is empty.\n\n" +
      "Run \"Export Road Segments for District\" before exporting pickups with segment IDs."
    );
    return false;
  }

  // Flatten into an array of usable segments
  var segmentList = [];
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var seg = districtRoadSegments[key];
    if (!seg) continue;

    // parse the four coordinate endpoints for the segment
    var sLat = parseFloat(seg.StartLat);
    var sLon = parseFloat(seg.StartLon);
    var eLat = parseFloat(seg.EndLat);
    var eLon = parseFloat(seg.EndLon);
    // skip segments with invalid coordinates
    if (!isFinite(sLat) || !isFinite(sLon) || !isFinite(eLat) || !isFinite(eLon)) continue;

    // push a normalized segment object that is easier to work with
    segmentList.push({
      key: key,
      id: seg.SegmentId || seg.segmentId || key,
      wayId: seg.WayID || "",
      name: seg.Name || "",
      type: seg.HighwayType || "",
      surface: seg.Surface || "",
      lanes: seg.Lanes || "",
      maxspeed: seg.Maxspeed || "",
      oneway: seg.Oneway || "",
      lengthMeters: parseFloat(seg.LengthMeters),
      startLat: sLat,
      startLon: sLon,
      endLat: eLat,
      endLon: eLon
    });
  }

  // if nothing usable was created, inform the user and stop
  if (!segmentList.length) {
    alert("No usable road segments found in districtRoadSegments.");
    return false;
  }

  // we still keep this number around for information/logging if needed
  var maxMatchMeters = 80; // about 260 feet (not used to *block* matches anymore)

  // loop through every pickup and try to match it to the nearest segment
  for (var r = 0; r < pickupRows.length; r++) {
    var row = pickupRows[r];
    var lat = parseFloat(row.Latitude || row.latutude);
    var lon = parseFloat(row.Longitude || row.longitude);
    // skip rows that cannot be geocoded
    if (!isFinite(lat) || !isFinite(lon)) continue;

    var bestSeg = null;
    var bestDist = Infinity;

    // loop through all segments to find the nearest one
    for (var j = 0; j < segmentList.length; j++) {
      var seg2 = segmentList[j];
      var d;

      // prefer a proper point-to-segment distance function when present
      if (typeof pointToSegmentDistanceMeters === "function") {
        d = pointToSegmentDistanceMeters(lat, lon, seg2.startLat, seg2.startLon, seg2.endLat, seg2.endLon);
      } else {
        // very rough fallback: distance to segment midpoint
        var midLat = (seg2.startLat + seg2.endLat) / 2;
        var midLon = (seg2.startLon + seg2.endLon) / 2;
        d = haversineMeters(lat, lon, midLat, midLon);
      }

      // hold onto the segment that is closest so far
      if (d < bestDist) {
        bestDist = d;
        bestSeg = seg2;
      }
    }

    // IMPORTANT CHANGE:
    // Always attach the nearest segment if we found one,
    // even if it's the same segment as another pickup, or a bit farther away.
    if (bestSeg) {
      row["Road Segment Id"] = bestSeg.id;
      row["Road Segment Key"] = bestSeg.key;
      row["Road Segment WayId"] = bestSeg.wayId;
      row["Road Segment Name"] = bestSeg.name;
      row["Road Segment Start Lat."] = bestSeg.startLat;
      row["Road Segment Start Long."] = bestSeg.startLon;
      row["Road Segment End Lat."] = bestSeg.endLat;
      row["Road Segment End Long."] = bestSeg.endLon;
      row["Road Segment Length (meters)"] = isFinite(bestSeg.lengthMeters) ? bestSeg.lengthMeters : "";
      row["Road Type"] = bestSeg.type;
      row["Road Surface"] = bestSeg.surface;
      row["Road Lanes"] = bestSeg.lanes;
      row["Road Maxspeed"] = bestSeg.maxspeed;
      row["Road Oneway"] = bestSeg.oneway;
      // keep the distance so your professor can see how close the pickup is to the segment
      row["Segment Match Distance (m)"] = Math.round(bestDist);
    } else {
      // truly no usable segment found – clear fields to avoid stale or misleading data
      row["Road Segment Id"] = "";
      row["Road Segment Key"] = "";
      row["Road Segment WayId"] = "";
      row["Road Segment Name"] = "";
      row["Road Segment Start Lat."] = "";
      row["Road Segment Start Long."] = "";
      row["Road Segment End Lat."] = "";
      row["Road Segment End Long."] = "";
      row["Road Segment Length (meters)"] = "";
      row["Road Type"] = "";
      row["Road Surface"] = "";
      row["Road Lanes"] = "";
      row["Road Maxspeed"] = "";
      row["Road Oneway"] = "";
      row["Segment Match Distance (m)"] = "";
    }
  }

  // signal that the operation completed successfully
  return true;
}

// wrapper that runs segment assignment and then exports the updated rows to Excel
function exportPickupRowsWithSegments() {
  // guard against exporting nothing
  if (!pickupRows || pickupRows.length === 0) {
    alert("No pickup data to export.");
    return;
  }
  // XLSX must be present in order to write files
  if (typeof XLSX === "undefined") {
    alert("XLSX library not found. Please include SheetJS on the page first.");
    return;
  }

  // first, try to assign segments to each pickup
  var ok = assignSegmentsToPickups();
  if (!ok) return;

  // refresh hover text so segments show immediately after export assignment
  if (typeof refreshPickupTooltips === "function") {
    refreshPickupTooltips();
  }

  // create a workbook and sheet with updated pickupRows data
  var wb = XLSX.utils.book_new();
  var ws = XLSX.utils.json_to_sheet(pickupRows);
  XLSX.utils.book_append_sheet(wb, ws, "Pickups+Segments");
  XLSX.writeFile(wb, "pickup_points_with_segments.xlsx");
  alert(
    "Export complete: pickup_points_with_segments.xlsx\n\n" +
    "In Excel, group or filter by 'Road Segment Id' to see which pickup points share the same segment."
  );
}

/* ----------------------------------------------------------------------------
   Pickup Points Tools box (drag, save, hide markers, export with segments)
---------------------------------------------------------------------------- */

// show all pickups again (used by button in tools box)
function showAllPickups() {
  if (pickupMarkersLayer) {
    // restore markers to full opacity and reattach click handlers
    pickupMarkersLayer.eachLayer(marker => {
      marker.setOpacity(1);
      if (marker.setStyle) marker.setStyle({ fillOpacity: 0.8 });
      // Re-enable clicks by reattaching the Link Mode handler if row reference exists
      const row = marker._pickupRowRef;
      if (row) {
        marker.off('click');
        marker.on('click', () => handlePickupClickWithSegmentSelection(row));
      }
    });
  }
  console.log("All pickups restored");
}

// fades markers for pickups that already belong to any saved Link Mode route
function hideUsedPickups() {
  // retrieve all previously saved routes from localStorage
  const savedRoutes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  
  // Collect all used coordinates
  const usedCoords = new Set();
  savedRoutes.forEach(route => {
    if (Array.isArray(route.stops)) {
      route.stops.forEach(stop => {
        // store coordinates with 4 decimal precision as a string key
        usedCoords.add(`${stop.lat.toFixed(4)},${stop.lon.toFixed(4)}`);
      });
    }
  });
  
  // Hide matching pickups
  if (pickupMarkersLayer) {
    // walk over each marker in the pickup layer
    pickupMarkersLayer.eachLayer(marker => {
      const lat = marker.getLatLng().lat;
      const lon = marker.getLatLng().lng;
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      
      // if this marker’s coordinate appears in usedCoords, fade it and disable clicks
      if (usedCoords.has(key)) {
        marker.setOpacity(0.2);
        if (marker.setStyle) marker.setStyle({ fillOpacity: 0.2 });
        marker.off('click'); // can't click faded ones
      }
    });
  }
  
  console.log(`Faded ${usedCoords.size} already-used pickups`);
}

// builds a small floating box that holds buttons related to pickup markers
function createPickupDragControlBox() {
  // avoid creating duplicate boxes if one already exists
  if (document.getElementById("pickup-drag-controls")) { return; }

  // outer container div for the control box
  var box = document.createElement("div");
  box.id = "pickup-drag-controls";
  box.style.position = "absolute";
  box.style.top = "260px";
  box.style.right = "10px";
  box.style.zIndex = "1300";
  box.style.background = "white";
  box.style.padding = "6px";
  box.style.border = "1px solid #aaa";   // FIXED: syntax error
  box.style.borderRadius = "4px";

  // simple title so it is clear what these buttons do
  var title = document.createElement("div");
  title.innerText = "Pickup Points Tools";
  title.style.fontWeight = "bold";
  title.style.marginBottom = "6px";
  box.appendChild(title);

  // moved: hide/show pickup markers button, now lives inside this box
  var hideBtn = document.createElement("button");
  hideBtn.id = "pickup-toggle-btn";

  // if pickupMarkersVisible is not defined yet, assume markers should be visible
  if (typeof pickupMarkersVisible === "undefined") {
    // default to true if global was not set for some reason
    pickupMarkersVisible = true;
  }

  // initial label on the button depends on current visibility state
  hideBtn.innerText = pickupMarkersVisible ? "Hide Pickup Markers" : "Show Pickup Markers";

  // toggle the visibility of the pickup marker layer when clicked
  hideBtn.onclick = function () {
    pickupMarkersVisible = !pickupMarkersVisible;
    if (pickupMarkersVisible) {
      pickupMarkersLayer.addTo(map);
      hideBtn.innerText = "Hide Pickup Markers";
    } else {
      map.removeLayer(pickupMarkersLayer);
      hideBtn.innerText = "Show Pickup Markers";
    }
  };
  box.appendChild(hideBtn);
  box.appendChild(document.createElement("br"));

  // button to turn dragging on/off for pickup markers
  var toggleButton = document.createElement("button");
  toggleButton.id = "pickup-drag-toggle-button";
  toggleButton.innerText = "Enable Drag";
  // clicking this button flips the drag state
  toggleButton.onclick = function () { setPickupMarkerDragging(!isPickupDraggingEnabled); };
  box.appendChild(toggleButton);
  box.appendChild(document.createElement("br"));

  // button to save pickups back out to Excel
  var saveButton = document.createElement("button");
  saveButton.innerText = "Save to Excel";
  // clicking this button triggers an export of pickupRows
  saveButton.onclick = savePickupRowsToExcel;
  box.appendChild(saveButton);

  // button to export pickups with attached segment IDs
  var segButton = document.createElement("button");
  segButton.innerText = "Export w/ Segment IDs";
  segButton.style.display = "block";
  segButton.style.marginTop = "4px";
  // clicking this button runs the segment export workflow
  segButton.onclick = exportPickupRowsWithSegments;
  box.appendChild(segButton);

  // NEW: Hide/Show used pickups moved into this tools box
  var hideUsedBtn = document.createElement("button");
  hideUsedBtn.innerText = "Hide Used Pickups";
  hideUsedBtn.style.display = "block";
  hideUsedBtn.style.marginTop = "4px";
  hideUsedBtn.onclick = hideUsedPickups;
  box.appendChild(hideUsedBtn);

  var showAllBtn = document.createElement("button");
  showAllBtn.innerText = "Show All Pickups";
  showAllBtn.style.display = "block";
  showAllBtn.style.marginTop = "4px";
  showAllBtn.onclick = showAllPickups;
  box.appendChild(showAllBtn);

  // attach the box onto the document so it appears on the map
  document.body.appendChild(box);
}

// show the tools box immediately on load
createPickupDragControlBox();

// also try to wire draggable markers immediately in case pickups are already on the map
// (this makes dragging "ready as soon as the app runs" for pre-existing markers)
collectPickupMarkersFromMap();

// NOTE: removed the old polling "startPickupMarkerSetupWhenReady" timer;
// dragging is now wired directly after pickups are loaded in handlePickupRowsAfterUpload().


//start of task #86, refrenced Claude.AI

// Global flags
// master flag for whether segment-based selection for Link Mode is enabled
window.segmentSelectionEnabled = false;
// field in each pickup row that will be used as the grouping key when selecting “same segment”
window.segmentSelectionField = "Road Segm"; // default field

// Create toggle button with field selector
// builds a small UI box that controls segment selection and lets the user choose the grouping field
function createSegmentSelectionToggle() {
  // never build a second box if one already exists
  if (document.getElementById("segment-selection-toggle")) return;
  
  // outer container for the toggle UI
  const box = document.createElement("div");
  box.id = "segment-selection-toggle";
  Object.assign(box.style, {
    position: "absolute", top: "500px", right: "10px", zIndex: "1300",
    background: "white", padding: "8px", border: "1px solid #aaa",
    borderRadius: "4px", fontFamily: "Arial", fontSize: "12px",
    minWidth: "240px"
  });
  
  
  // Checkbox row
  // label that wraps the checkbox and its text so they act as a single clickable row
  const label = document.createElement("label");
  label.style.cssText = "display:flex;align-items:center;gap:6px;cursor:pointer;margin-bottom:8px";
  
  // checkbox that toggles segmentSelectionEnabled
  const chk = document.createElement("input");
  chk.type = "checkbox";
  chk.onchange = () => { window.segmentSelectionEnabled = chk.checked; };
  
  // text next to the checkbox describing what it does
  const txt = document.createElement("span");
  txt.textContent = "Select all pickups on same:";
  txt.style.fontWeight = "bold";
  
  // assemble checkbox row
  label.append(chk, txt);
  box.appendChild(label);
  
  // Dropdown for field selection
  // small text label above the dropdown
  const selectLabel = document.createElement("div");
  selectLabel.textContent = "Group by field:";
  selectLabel.style.fontSize = "11px";
  selectLabel.style.marginBottom = "4px";
  selectLabel.style.color = "#666";
  box.appendChild(selectLabel);
  
  // dropdown that lists fields that can be used for grouping (segment, road, school, etc.)
  const select = document.createElement("select");
  select.id = "segment-field-selector";
  select.style.cssText = "width:100%;padding:4px;font-size:11px";
  
  // Common fields to group by
  const fields = [
    "Road Segm",
    "Road Name", 
    "Road No.",
    "Pickup Point Name",
    "School Name",
    "District Name",
    "Address"
  ];
  
  // add each field as an option in the dropdown
  fields.forEach(field => {
    const option = document.createElement("option");
    option.value = field;
    option.textContent = field;
    select.appendChild(option);
  });
  
  // when the dropdown changes, update the global segmentSelectionField
  select.onchange = () => { 
    window.segmentSelectionField = select.value;
    console.log("Grouping by:", select.value);
  };
  
  // attach the dropdown and label to the box
  box.appendChild(select);
  // finally attach the whole box to the document
  document.body.appendChild(box);
}

// Get all pickups with same field value
// finds all pickup rows that share the same value for the currently selected grouping field
function getPickupsOnSameSegment(pickup) {
  // determine which field is being used for grouping
  const field = window.segmentSelectionField || "Road Segm";
  // read that field from the clicked pickup and normalize the text
  const value = (pickup[field] || "").toString().trim();
  
  // if the clicked pickup does not have a value for that field, just return it alone
  if (!value) {
    console.warn(`Pickup has no value for field "${field}"`);
    return [pickup];
  }
  
  // filter pickupRows to those having the same normalized value for the grouping field
  const matches = pickupRows.filter(r => {
    const rValue = (r[field] || "").toString().trim();
    return rValue && rValue === value;
  });
  
  console.log(`Found ${matches.length} pickups with ${field} = "${value}"`);
  return matches;
}

// Modified click handler
// handles marker clicks in Link Mode with optional segment-based bulk selection
function handlePickupClickWithSegmentSelection(row) {
  // if Link Mode is not active, ignore the click
  if (!linkMode) return;
  // ensure Link Mode settings are in a clean state
  checkSettings();
  
  // Starting route
  // if no points have been selected yet, this click starts a new route
  if (selectedPoints.length === 0) {
    // either select just this row or every pickup that matches its grouping field
    selectedPoints = window.segmentSelectionEnabled ? getPickupsOnSameSegment(row) : [row];
    // if more than one point is selected, build a small note about that
    const msg = selectedPoints.length > 1 ? ` (+ ${selectedPoints.length - 1} more on same ${window.segmentSelectionField})` : "";
    alert(`Route started${msg}.\n\nSelect more pickups, then click a SCHOOL to end.`);
    // update the student counter based on selected pickup demands
    updateStudentCounter();
    // draw a preview line for the new route
    drawRoutePreview();
    return;
  }
  
  // at this point, there is an existing route and the click is either adding or removing
  const idx = selectedPoints.indexOf(row);
  
  if (idx > 0) {
    // Deselect (protect index 0)
    // if the clicked row is not the first one, treat this as a deselect operation
    if (window.segmentSelectionEnabled) {
      // remove all pickups that share the same grouping field value, except the first
      getPickupsOnSameSegment(row).forEach(p => {
        const i = selectedPoints.indexOf(p);
        if (i > 0) selectedPoints.splice(i, 1);
      });
    } else {
      // when grouping is off, remove only this one pickup
      selectedPoints.splice(idx, 1);
    }
  } else if (idx === -1) {
    // Select
    // if this row is not part of the route yet, add it (and possibly its matching group)
    const toAdd = window.segmentSelectionEnabled ? getPickupsOnSameSegment(row) : [row];
    // add each candidate only once
    toAdd.forEach(p => { if (!selectedPoints.includes(p)) selectedPoints.push(p); });
  }
  
  // after selection changes, recalc student count and redraw preview
  updateStudentCounter();
  drawRoutePreview();
}

// Helper: Update counter
// recomputes total students across selectedPoints and updates the on-screen counter box
function updateStudentCounter() {
  // sum demand values from all selected pickup rows
  const total = selectedPoints.reduce((sum, r) => sum + (parseInt(r.demand || r.Demand || 0) || 0), 0);
  // locate the student counter element in the route tools UI
  const box = document.querySelector(".student-counter");
  // if found, show the current total
  if (box) box.innerHTML = `<strong>Students on Bus:</strong> ${total}`;
  // if there is a bus capacity defined and this total meets or exceeds it, warn about a full bus
  if (typeof BUS_CAPACITY !== "undefined" && total >= BUS_CAPACITY) alert(`Bus full! ${total} students.`);
}

// Helper: Draw preview
// draws or updates a simple polyline route preview using the currently selected points
function drawRoutePreview() {
  try {
    let school = null;
    // locate the school marker that matches the schoolName for the first pickup
    if (Array.isArray(schoolMarkers)) {
      school = schoolMarkers.find(m => m.schoolName === selectedPoints[0].schoolName);
    }
    
    // build coordinate pairs for all selected pickups
    let coords = selectedPoints.map(p => {
      const lat = parseFloat(p.latutude || p.Latitude);
      const lon = parseFloat(p.longitude || p.Longitude);
      return !isNaN(lat) && !isNaN(lon) ? [lat, lon] : null;
    }).filter(Boolean);
    
    // if a matching school marker was found, insert it at the start of the coordinate list
    if (school) coords.unshift([school.schoolLat, school.schoolLon]);
    
    // remove any existing preview line before drawing a new one
    if (routeLine) map.removeLayer(routeLine);
    if (coords.length > 1) {
      // create a simple polyline in blue to show the approximate route
      routeLine = L.polyline(coords, { color: 'blue', weight: 4 }).addTo(map);
      // pan map to center this preview on screen
      map.panTo(routeLine.getBounds().getCenter());
    } else {
      // if there are not enough points for a line, clear the reference
      routeLine = null;
    }
  } catch (e) { console.error("Route preview failed:", e); }
}

//task #86


//task #93 #94 references: Claude.AI

/* ----------------------------------------------------------------------------
   References:
   - ChatGPT 
   - Leaflet: https://leafletjs.com/reference.html
   - Leaflet Routing Machine: https://www.liedman.net/leaflet-routing-machine/
   - SheetJS: https://docs.sheetjs.com/
   - Overpass API: https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL
   - Overpass Turbo: https://overpass-turbo.eu/
   - Mapbox Geocoding API: https://docs.mapbox.com/api/search/geocoding/
   - MDN Fetch API: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
   - MDN createElement: https://developer.mozilla.org/en-US/docs/Web/API/Document/createElement
   - MDN setInterval: https://developer.mozilla.org/en-US/docs/Web/API/setInterval
   - Leaflet color markers: https://github.com/pointhi/leaflet-color-markers
---------------------------------------------------------------------------- */
