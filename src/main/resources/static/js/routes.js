// routes.js – route save/load UI using localStorage    
// High-level: this file manages saving, loading, editing, exporting, and drawing bus routes,
// both for the right-side "Routes" box and the top-middle Link Mode route tools.

const MAX_SAVED_ROUTES = 30; // maximum number of routes kept in localStorage before older ones are dropped

// multi-view support keeps additional polylines on map
const ROUTE_COLORS = ["blue", "green", "red", "purple", "orange", "gold", "brown", "teal"]; // color palette used for multiple routes on the map
let multiRouteLayers = [];   // array of {layer: L.Polyline, name: string} for all extra drawn routes
let colorIndex = 0;          // index into ROUTE_COLORS when drawing multiple saved routes

// roads vs euclidean display mode default: Euclidean because it's fast
let useRoadsMode = false;    // when true, routes are snapped to roads using OSRM instead of straight lines

// linkmode snap toggle (for the top-middle box)
window.__LINKMODE_SNAP_ON = window.__LINKMODE_SNAP_ON || false; // shared flag that tells Link Mode whether to snap routes to roads


/* =========================================================================
   Spinner overlay for slower road snapping
   ========================================================================= */

function ensureSpinnerElements() {
  // This function makes sure the spinner CSS and DOM elements exist once.

  // Add CSS once
  if (!document.getElementById("route-spinner-style")) {
    const style = document.createElement("style"); // create a style tag to hold spinner CSS
    style.id = "route-spinner-style";              // give the style tag a stable id so it is not duplicated
    style.textContent = `
#route-spinner {
  position: fixed; inset: 0;
  display: none; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.35);
  z-index: 99999;
}
#route-spinner .rs-box {
  background: #fff; border: 1px solid #ccc; border-radius: 8px;
  padding: 12px 16px; min-width: 220px; display: flex; align-items: center; gap: 10px;
  font-family: Arial, sans-serif; font-size: 13px;
  box-shadow: 0 2px 10px rgba(0,0,0,0.2);
}
#route-spinner .rs-spin {
  width: 18px; height: 18px; border-radius: 50%;
  border: 3px solid #e0e0e0; border-top-color: #4285f4;
  animation: rs-rotate 0.8s linear infinite;
}
@keyframes rs-rotate { to { transform: rotate(360deg); } }
    `;
    document.head.appendChild(style);              // inject spinner CSS into the document
  }
  // Add overlay once
  if (!document.getElementById("route-spinner")) {
    const overlay = document.createElement("div"); // outer overlay that dims the page
    overlay.id = "route-spinner";
    const box = document.createElement("div");     // inner box that holds the spinner and text
    box.className = "rs-box";
    const spin = document.createElement("div");    // animated spinner circle
    spin.className = "rs-spin";
    const text = document.createElement("div");    // status text next to spinner
    text.className = "rs-text";
    text.textContent = "Working...";
    box.appendChild(spin);                         // assemble spinner box
    box.appendChild(text);
    overlay.appendChild(box);                      // attach box to overlay
    document.body.appendChild(overlay);            // attach overlay to the page
  }
}

function showSpinner(message) {
  // Show the spinner overlay with an optional custom message
  ensureSpinnerElements();                                     // make sure DOM + CSS are present
  const overlay = document.getElementById("route-spinner");    // get the overlay element
  const text = overlay.querySelector(".rs-text");              // find the text node inside
  if (text && message) text.textContent = message;             // update message if provided
  overlay.style.display = "flex";                              // make the overlay visible and centered
}

function hideSpinner() {
  // Hide the spinner overlay
  const overlay = document.getElementById("route-spinner"); // locate overlay
  if (overlay) overlay.style.display = "none";              // hide it if present
}


/* =========================
   UI: Save/Load box (right)
   ========================= */

function createRouteSaveLoadBox() {
  // Build the right-side "Routes" toolbox once and attach it to the DOM.
  if (document.getElementById("route-save-load-box")) return; // if box already exists, do nothing

  const box = document.createElement("div");           // container div for the toolbox
  box.id = "route-save-load-box";
  box.style.position = "absolute";                     // position the box over the map
  box.style.top = "100px";
  box.style.right = "10px";
  box.style.zIndex = "1300";
  box.style.background = "white";
  box.style.padding = "6px";
  box.style.border = "1px solid #aaa";
  box.style.borderRadius = "4px";
  box.style.fontFamily = "Arial";
  box.style.fontSize = "12px";

  const title = document.createElement("div");         // title label for the box
  title.innerHTML = "<strong>Routes</strong>";
  box.appendChild(title);

  const saveBtn = document.createElement("button");    // button to save the current route from the map
  saveBtn.innerText = "Save Current Route";
  saveBtn.onclick = saveCurrentRoute;                  // hook up to saveCurrentRoute handler
  box.appendChild(saveBtn);
  box.appendChild(document.createElement("br"));       // line break after save button

  const listBtn = document.createElement("button");    // button to show saved routes list
  listBtn.innerText = "Show Saved Routes";
  listBtn.onclick = showSavedRoutes;                   // hook up to showSavedRoutes
  box.appendChild(listBtn);

  box.appendChild(document.createElement("br"));       // line break before CSV tools

  const importBtn = document.createElement("button");  // button to import saved routes from CSV
  importBtn.innerText = "Load Routes from CSV";
  importBtn.onclick = openCsvFileDialog;               // open file picker for CSV
  box.appendChild(importBtn);
  box.appendChild(document.createElement("br"));

  const exportBtn = document.createElement("button");  // button to export saved routes to CSV
  exportBtn.innerText = "Export Routes to CSV";
  exportBtn.onclick = exportRoutesToCsv;               // trigger CSV export logic
  box.appendChild(exportBtn);

  document.body.appendChild(box);                      // finally attach the box to the document
}

function saveCurrentRoute() {
  // Saves the currently drawn route (from routeLine or routingControl) into localStorage.
  if (!routeLine && !routingControl) {
    alert("No route available to save yet."); // no active route found
    return;
  }

  // Get the coordinates for the visible route
  let coords = [];                                  // array of [lat, lng]
  if (routeLine) {
    // if routeLine exists, pull its vertices directly
    coords = routeLine.getLatLngs().map(p => [p.lat, p.lng]);
  } else if (routingControl && routingControl.getWaypoints) {
    // fallback: read waypoints from Leaflet Routing Machine control
    coords = routingControl.getWaypoints()
      .filter(w => w.latLng)
      .map(w => [w.latLng.lat, w.latLng.lng]);
  }
  if (coords.length < 2) {
    alert("No valid route found.");                  // route needs at least 2 points
    return;
  }

  // Work out capacity = total students on this bus
  const totalStudents = (Array.isArray(selectedPoints) ? selectedPoints : []).reduce((sum, r) => {
    // accumulate students using helper that knows how to read different field names
    return sum + getStudentsFromSelectedPoint(r);
  }, 0);

  // --- Euclidean distance (straight line) ---
  let euclidMeters = 0;                              // overall straight-line distance in meters
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];                      // previous point
    const curr = coords[i];                          // current point
    euclidMeters += haversineMeters(prev[0], prev[1], curr[0], curr[1]); // sum segment distances
  }
  const euclidMiles = (euclidMeters / 1609.34).toFixed(2); // convert meters to miles, fixed decimals

  // --- Road distance (if the routing control knows it) ---
  let roadMiles = null;          // snapped distance in miles from OSRM/Leaflet Routing Machine
  let roadTimeMinutes = null;    // snapped travel time estimate in minutes
  if (routingControl && routingControl._selectedRoute && routingControl._selectedRoute.summary) {
    const summary = routingControl._selectedRoute.summary; // OSRM summary object
    if (typeof summary.totalDistance === "number") {
      roadMiles = (summary.totalDistance / 1609.34).toFixed(2); // OSRM meters -> miles
    }
    // try to read time from router, fall back to simple 25 mph if needed
    if (typeof summary.totalTime === "number") {
      roadTimeMinutes = Math.round(summary.totalTime / 60);     // OSRM seconds -> minutes
    } else if (roadMiles) {
      const avgSpeedMph = 25;                                   // default bus speed for estimate
      roadTimeMinutes = Math.round((parseFloat(roadMiles) / avgSpeedMph) * 60);
    }
  }

  // Keep old distanceMiles field for backwards compatibility
  const distanceMiles = roadMiles || euclidMiles; // store either road miles or straight miles as legacy field

  const name = prompt("Enter a name for this route:", "Route " + (new Date()).toLocaleTimeString()); // ask for route label
  if (!name) return;                                  // cancel if empty

  const savedRoutes = JSON.parse(localStorage.getItem("savedRoutes") || "[]"); // load existing routes
  if (savedRoutes.length >= MAX_SAVED_ROUTES) savedRoutes.shift();             // drop oldest if over limit

  // Save both distances plus capacity
  savedRoutes.push({
    name,                                             // route name
    coords,                                           // raw coordinates array
    distanceMiles,   // main distance field kept for older code
    euclidMiles,     // straight-line miles
    roadMiles,       // snapped road miles (may be null)
    totalStudents,   // total number of students on this bus
    timestamp: new Date().toLocaleString()            // human-readable timestamp
  });
  localStorage.setItem("savedRoutes", JSON.stringify(savedRoutes)); // persist updated list

  // Clear current in-progress route
  selectedPoints = [];                                // reset points list
  if (routeLine) { map.removeLayer(routeLine); routeLine = null; } // remove active polyline
  if (typeof updateCurrentRouteStats === "function") {
    // refresh the bottom-left capacity box to show zeros
    updateCurrentRouteStats();
  }

  const distanceText = roadMiles
    ? euclidMiles + " mi straight / " + roadMiles + " mi roads"
    : euclidMiles + " mi straight";                  // text summary of distance

  let alertMsg = `Saved route "${name}" (${distanceText}, ${totalStudents} students).`; // base message
  if (roadMiles && roadTimeMinutes != null) {
    const roadTimeText = roadTimeMinutes < 60
      ? `${roadTimeMinutes} min`
      : `${Math.floor(roadTimeMinutes / 60)} hr ${roadTimeMinutes % 60} min`; // convert minutes to hr+min
    alertMsg += `\nRoads: ${roadMiles} mi (~${roadTimeText})`;                // append road-based estimate
  }
  alert(alertMsg);                                      // show final confirmation
}


/* ======================================================
   Saved routes list (right) + multi-view + mode toggles
   ====================================================== */

function showSavedRoutes() {
  // Build and display the "Saved Routes" popup listing all saved routes from localStorage.
  const savedRoutes = JSON.parse(localStorage.getItem("savedRoutes") || "[]"); // read saved routes
  if (savedRoutes.length === 0) { alert("No saved routes yet."); return; }      // nothing to show

  const existingList = document.getElementById("route-list-box");               // remove any old list
  if (existingList) document.body.removeChild(existingList);

  const listDiv = document.createElement("div");           // main popup container
  listDiv.id = "route-list-box";
  listDiv.style.position = "absolute";
  listDiv.style.top = "350px";
  listDiv.style.right = "10px";
  listDiv.style.zIndex = "1600";
  listDiv.style.background = "white";
  listDiv.style.padding = "8px";
  listDiv.style.border = "1px solid " + " #999";
  listDiv.style.borderRadius = "6px";
  listDiv.style.boxShadow = "0 1px 4px rgba(0,0,0,0.3)";
  listDiv.style.fontFamily = "Arial";
  listDiv.style.fontSize = "12px";
  listDiv.style.maxHeight = "300px";
  listDiv.style.overflowY = "auto";

  const title = document.createElement("div");             // heading label
  title.innerHTML = "<strong>Saved Routes</strong><hr>";
  listDiv.appendChild(title);

  // Multi-view toggle row
  const multiRow = document.createElement("label");        // container label for multi-view checkbox
  multiRow.style.display = "flex";
  multiRow.style.alignItems = "center";
  multiRow.style.gap = "6px";
  multiRow.style.marginBottom = "6px";

  const multiChk = document.createElement("input");        // checkbox to allow multiple routes visible
  multiChk.type = "checkbox";
  multiChk.id = "route-multiview-chk";

  const multiText = document.createElement("span");        // descriptive text for multi-view
  multiText.textContent = "Multi-view (keep & add)";

  multiRow.appendChild(multiChk);                          // assemble multi-view row
  multiRow.appendChild(multiText);
  listDiv.appendChild(multiRow);

  // Mode toggle row Euclidean vs Roads (for the right box only)
  const modeRow = document.createElement("label");         // container for straight vs roads mode
  modeRow.style.display = "flex";
  modeRow.style.alignItems = "center";
  modeRow.style.gap = "6px";
  modeRow.style.margin = "6px 0";

  const roadsChk = document.createElement("input");        // checkbox that switches between straight and snapped
  roadsChk.type = "checkbox";
  roadsChk.id = "route-roadmode-chk";
  roadsChk.onchange = () => {
    useRoadsMode = !!roadsChk.checked; // true = streets, false = straight lines
  };

  const roadsText = document.createElement("span");        // text explaining road mode toggle
  roadsText.textContent = "Use roads (snap to streets — slower)";

  modeRow.appendChild(roadsChk);
  modeRow.appendChild(roadsText);
  listDiv.appendChild(modeRow);

  // Helper buttons row (Hide All / Draw All / Close)
  const multiBtns = document.createElement("div");         // row of helper buttons
  multiBtns.style.display = "flex";
  multiBtns.style.gap = "6px";
  multiBtns.style.marginBottom = "6px";

  const clearShownBtn = document.createElement("button");  // button to remove all drawn routes from map
  clearShownBtn.innerText = "Hide All";
  clearShownBtn.title = "Remove all currently drawn routes from the map";
  clearShownBtn.onclick = () => clearAllShownRoutes();

  const drawAllBtn = document.createElement("button");     // button to draw every saved route at once
  drawAllBtn.innerText = "Draw All";
  drawAllBtn.title = "Draw every saved route using the selected mode";
  drawAllBtn.onclick = async () => {
    if (!multiChk.checked) {
      alert("Turn on Multi-view first to keep multiple routes visible."); // require multi-view for mass draw
      return;
    }
    clearAllShownRoutes();                                       // clear any existing multi-route layers
    if (useRoadsMode) showSpinner("Drawing all routes on roads..."); // show spinner in road mode
    try {
      // Draw sequentially to be easy on OSRM when using roads
      for (const r of savedRoutes) {
        await drawRoute(r, /*keepExisting=*/true, /*useRoads=*/useRoadsMode, /*manageSpinner=*/false);
      }
    } finally {
      if (useRoadsMode) hideSpinner();                            // always hide spinner when done
    }
  };

  const closeBtnTop = document.createElement("button");   // top Close button for the popup
  closeBtnTop.innerText = "Close";
  closeBtnTop.onclick = () => document.body.removeChild(listDiv);

  multiBtns.appendChild(clearShownBtn);
  multiBtns.appendChild(drawAllBtn);
  multiBtns.appendChild(closeBtnTop);
  listDiv.appendChild(multiBtns);

  // Buttons for each saved route
  savedRoutes.forEach(route => {
    const btn = document.createElement("button");         // button representing a single saved route
    btn.style.display = "block";
    btn.style.marginBottom = "4px";
    btn.style.width = "100%";

    // Figure out what distances and capacity can be shown.
    const straightMiles = route.euclidMiles || route.distanceMiles || "N/A"; // prefer explicit straight miles
    const roadMiles = route.roadMiles || null;              // road miles if stored
    const students = (route.totalStudents != null)
      ? route.totalStudents
      : 0;                                                  // default to zero if missing

    let distanceLabel = straightMiles + " mi straight";     // base label
    if (roadMiles) {
      distanceLabel += " / " + roadMiles + " mi roads";     // append road distance
    }

    btn.innerHTML = `${route.name}<br><small>${distanceLabel} | ${students} students</small>`; // text and stats
    btn.title = `🚌 ${students} students — ${distanceLabel}`;                                   // tooltip summary
    btn.onmouseenter = () => { btn.style.backgroundColor = "#e8f0fe"; btn.style.cursor = "pointer"; }; // hover style
    btn.onmouseleave = () => { btn.style.backgroundColor = "white"; };                              // reset style
    btn.onclick = async () => {
      // when clicked, draw this specific route in single-view or multi-view mode
      const isMulti = !!multiChk.checked;
      const roadsMode = !!document.getElementById("route-roadmode-chk")?.checked;
      if (roadsMode) showSpinner("Snapping route to roads...");
      try {
        await drawRoute(route, isMulti, roadsMode, /*manageSpinner=*/false); // render route on map
      } finally {
        if (roadsMode) hideSpinner();                                        // hide spinner if used
      }
      if (!isMulti) document.body.removeChild(listDiv);                      // close dialog in single-view mode
    };
    listDiv.appendChild(btn);
  });

  // Clear-All-Saved + Close bottom buttons
  const clearBtn = document.createElement("button"); // button to wipe all saved routes from storage
  clearBtn.innerText = "Clear All Saved";
  clearBtn.style.marginTop = "6px";
  clearBtn.onclick = () => {
    if (confirm("Clear all saved routes?")) {
      localStorage.removeItem("savedRoutes");        // remove the savedRoutes key entirely
      document.body.removeChild(listDiv);            // close the popup
    }
  };
  listDiv.appendChild(clearBtn);

  const closeBtn = document.createElement("button"); // bottom Close button
  closeBtn.innerText = "Close";
  closeBtn.style.marginTop = "4px";
  closeBtn.onclick = () => document.body.removeChild(listDiv);
  listDiv.appendChild(closeBtn);

  document.body.appendChild(listDiv);               // finally attach the popup to the document
}


/* --------------------------------------------------------
   CSV Import/Export for right-side savedRoutes
   -------------------------------------------------------- */

// Simple helper to escape CSV cell values (no full RFC parser)
function __csvEsc(value) {
  // Convert a value into a CSV-safe string, quoting if needed.
  if (value == null) return "";                                   // treat null/undefined as empty
  const str = String(value);                                      // cast to string
  if (str.indexOf(",") !== -1 || str.indexOf('"') !== -1 || str.indexOf("\n") !== -1) {
    // quote and escape inner quotes if commas, quotes, or newlines appear
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;                                                     // safe as-is
}

// Export localStorage["savedRoutes"] to a simple CSV file.
// One row per route, with coords serialized as "lat|lng;lat|lng;..."
function exportRoutesToCsv() {
  // Read savedRoutes from localStorage and download as a CSV.
  const savedRoutes = JSON.parse(localStorage.getItem("savedRoutes") || "[]");
  if (!savedRoutes.length) {
    alert("No saved routes to export.");                          // nothing to export
    return;
  }

  const lines = [];                                               // array of CSV lines
  lines.push([
    "name",
    "distanceMiles",
    "euclidMiles",
    "roadMiles",
    "totalStudents",
    "coords"
  ].join(","));                                                   // CSV header row

  savedRoutes.forEach(r => {
    // encode coords as "lat|lng;lat|lng;..."
    const coordStr = Array.isArray(r.coords)
      ? r.coords.map(c => `${c[0]}|${c[1]}`).join(";")
      : "";
    lines.push([
      __csvEsc(r.name),
      __csvEsc(r.distanceMiles || ""),
      __csvEsc(r.euclidMiles || ""),
      __csvEsc(r.roadMiles || ""),
      __csvEsc(r.totalStudents != null ? r.totalStudents : ""),
      __csvEsc(coordStr)
    ].join(","));
  });

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" }); // make a CSV blob
  const url = URL.createObjectURL(blob);                                         // create a temporary URL
  const a = document.createElement("a");                                         // hidden anchor to trigger download
  a.href = url;
  a.download = "saved-routes.csv";                                               // default filename
  document.body.appendChild(a);
  a.click();                                                                     // start download
  document.body.removeChild(a);                                                 // clean up DOM
  URL.revokeObjectURL(url);                                                     // release blob URL
}

// Open file picker and import routes into localStorage["savedRoutes"].
// This DOES NOT draw any routes automatically – it only updates storage.
// Use "Show Saved Routes" after importing to draw what is needed.
function openCsvFileDialog() {
  // Show a file input so a CSV containing saved routes can be imported.
  const input = document.createElement("input"); // create a hidden file input
  input.type = "file";
  input.accept = ".csv,text/csv";               // only allow CSV-like files
  input.onchange = () => {
    const file = input.files && input.files[0]; // get the selected file
    if (!file) return;
    const reader = new FileReader();            // set up a FileReader
    reader.onload = e => {
      try {
        importRoutesFromCsv(e.target.result, file.name); // parse and import CSV contents
      } catch (err) {
        console.error("CSV import failed:", err);        // log any error
        alert("Sorry, there was a problem reading that CSV.");
      }
    };
    reader.readAsText(file);                    // read as plain text
  };
  input.click();                                // open system file picker
}

function importRoutesFromCsv(text, fileName) {
  // Parse CSV text and merge its routes into localStorage["savedRoutes"].
  if (!text) {
    alert("CSV file was empty.");              // no content
    return;
  }

  const lines = text.split(/\r?\n/).filter(l => l.trim().length); // split into non-empty lines
  if (!lines.length) {
    alert("CSV file had no data.");           // no data rows
    return;
  }

  const header = lines[0].split(",");         // header columns
  const idxName   = header.indexOf("name");   // index of route name
  const idxDist   = header.indexOf("distanceMiles");
  const idxEuclid = header.indexOf("euclidMiles");
  const idxRoad   = header.indexOf("roadMiles");
  const idxStud   = header.indexOf("totalStudents");
  const idxCoords = header.indexOf("coords");

  if (idxName === -1 || idxCoords === -1) {
    alert("CSV is missing required columns 'name' or 'coords'."); // validation
    return;
  }

  const imported = [];                        // holds parsed route objects

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();             // data row
    if (!line) continue;

    // Very simple split – assumes no commas inside fields.
    const cells = line.split(",");            // naive split on commas
    const name = cells[idxName] || "";        // route name
    const distMiles = idxDist !== -1 ? cells[idxDist] : "";
    const euclidMiles = idxEuclid !== -1 ? cells[idxEuclid] : "";
    const roadMiles = idxRoad !== -1 ? cells[idxRoad] : "";
    const totalStudents = idxStud !== -1 ? parseInt(cells[idxStud] || "0", 10) : 0;
    const coordStr = cells[idxCoords] || "";  // encoded coords string

    if (!name || !coordStr) continue;         // require both name and coords

    const coords = coordStr.split(";").map(pair => {
      const [latStr, lngStr] = pair.split("|"); // split into lat/lng
      const lat = parseFloat(latStr);
      const lng = parseFloat(lngStr);
      return (isFinite(lat) && isFinite(lng)) ? [lat, lng] : null;
    }).filter(Boolean);                        // drop invalid pairs

    if (!coords.length) continue;              // require at least two points

    imported.push({
      name,
      coords,
      distanceMiles: distMiles || euclidMiles || "", // keep some distance as legacy field
      euclidMiles: euclidMiles || "",
      roadMiles: roadMiles || "",
      totalStudents: isNaN(totalStudents) ? 0 : totalStudents,
      timestamp: new Date().toLocaleString()
    });
  }

  if (!imported.length) {
    alert("No valid routes found in that CSV."); // nothing parsed
    return;
  }

  const existing = JSON.parse(localStorage.getItem("savedRoutes") || "[]"); // current saved routes

  // Merge: replace by name
  imported.forEach(r => {
    const idx = existing.findIndex(x => x.name === r.name); // see if route already exists
    if (idx !== -1) existing.splice(idx, 1);                 // remove old one when names match
    existing.push(r);                                        // add imported version
  });

  localStorage.setItem("savedRoutes", JSON.stringify(existing)); // save merged result

  alert(
    `Imported ${imported.length} route(s) from "${fileName || "CSV"}".\n` +
    `Use "Show Saved Routes" on the right to view/draw them.`
  );
}


/* ==========================================================
   Draw logic for the right-box routes Euclidean vs Roads
   ========================================================== */

async function drawRoute(route, keepExisting, useRoads, manageSpinner = false) {
  // Draw a route on the map either as straight lines or snapped to roads.
  if (!route || !Array.isArray(route.coords) || route.coords.length < 2) return; // require valid coords

  if (!keepExisting) {
    // Single-view mode: remove any existing main routeLine and multi-route layers
    if (routeLine) { try { map.removeLayer(routeLine); } catch (e) {} routeLine = null; }
    clearAllShownRoutes();
  }

  // Decide color: single view uses blue, multi cycles
  let colorToUse = keepExisting ? ROUTE_COLORS[colorIndex % ROUTE_COLORS.length] : "blue";

  // Euclidean mode, fast straight lines
  if (!useRoads) {
    if (!keepExisting) {
      // Single route view, just keep in routeLine
      routeLine = L.polyline(route.coords, { color: colorToUse, weight: 4 }).addTo(map);
      map.fitBounds(routeLine.getBounds());           // zoom to route extent
      return;
    }
    // Multi-view mode: keep each route in multiRouteLayers
    const poly = L.polyline(route.coords, { color: colorToUse, weight: 4, opacity: 0.9 }).addTo(map);
    multiRouteLayers.push({ layer: poly, name: route.name }); // store reference

    let bounds = poly.getBounds();                 // start with this route's bounds
    if (routeLine) bounds = bounds.extend(routeLine.getBounds()); // include main route if present
    multiRouteLayers.forEach(o => { bounds = bounds.extend(o.layer.getBounds()); }); // merge all
    map.fitBounds(bounds);                         // fit map to all drawn routes
    colorIndex++;                                  // move to next color
    return;
  }

  // Roads mode snaps to streets via OSRM
  try {
    if (manageSpinner) showSpinner("Snapping route to roads..."); // optional spinner here

    const osrmResult = await buildRoadPathFromCoords(route.coords); // ask OSRM for snapped path
    if (!osrmResult || !osrmResult.path || osrmResult.path.length < 2) {
      console.warn("OSRM failed, drawing straight line instead."); // log failure but fall back
      if (manageSpinner) hideSpinner();
      return drawRoute(route, keepExisting, false, /*manageSpinner=*/false); // fall back to straight-line
    }

    const osrmPath = osrmResult.path; // snapped [lat,lng] array from OSRM

    if (!keepExisting) {
      // single-view roads
      routeLine = L.polyline(osrmPath, { color: colorToUse, weight: 4 }).addTo(map);
      map.fitBounds(routeLine.getBounds());       // zoom to snapped route
      if (manageSpinner) hideSpinner();
      return;
    }

    // Multi-view roads drawing
    const poly = L.polyline(osrmPath, { color: colorToUse, weight: 4, opacity: 0.9 }).addTo(map);
    multiRouteLayers.push({ layer: poly, name: route.name });

    let bounds = poly.getBounds();
    if (routeLine) bounds = bounds.extend(routeLine.getBounds());
    multiRouteLayers.forEach(o => { bounds = bounds.extend(o.layer.getBounds()); });
    map.fitBounds(bounds);
    colorIndex++;
    if (manageSpinner) hideSpinner();
  } catch (e) {
    console.warn("Road mode failed:", e);            // catch any exception from OSRM call
    if (manageSpinner) hideSpinner();
    drawRoute(route, keepExisting, false, /*manageSpinner=*/false); // draw straight if road mode fails
  }
}


/* ========================================
   OSRM helper: snap lat,lon to road polyline
   ======================================== */

function buildRoadPathFromCoords(coords) {
  // Ask OSRM (via Leaflet Routing Machine) for a snapped path.
  // return both the path and the distance in meters so the UI can
  // show "road miles" in the UI.
  return new Promise((resolve) => {
    try {
      // Normalize inputs into Leaflet LatLng objects
      const latlngs = coords
        .map(c => (Array.isArray(c) && c.length >= 2) ? L.latLng(+c[0], +c[1]) : null)
        .filter(Boolean);                                  // drop malformed entries

      if (latlngs.length < 2) { resolve(null); return; }   // need at least two points

      // Drop consecutive duplicate points so OSRM has a cleaner path
      const dedup = [];                                    // list of unique consecutive latlngs
      let prev = null;
      for (const ll of latlngs) {
        if (!prev || Math.abs(prev.lat - ll.lat) > 1e-6 || Math.abs(prev.lng - ll.lng) > 1e-6) {
          dedup.push(ll);                                  // keep point if it differs beyond tolerance
          prev = ll;
        }
      }
      if (dedup.length < 2) { resolve(null); return; }     // still need at least two

      // Leaflet Routing Machine expects { latLng } objects
      const waypoints = dedup.map(ll => ({ latLng: ll })); // convert into LRM waypoint format

      // Call OSRM demo server.
      const router = L.Routing.osrmv1({
        serviceUrl: 'https://router.project-osrm.org/route/v1'
      });

      router.route(waypoints, (err, routes) => {
        // callback executed after OSRM returns a route or error
        if (err || !routes || !routes[0] || !routes[0].coordinates) {
          console.warn("OSRM routing error:", err || "no routes");
          resolve(null);
          return;
        }

        const first = routes[0];                           // first route from OSRM result

        // LRM returns an array of {lat, lng}
        const path = first.coordinates.map(p => [p.lat, p.lng]); // convert to [lat,lng] pairs

        // Get distance in meters if OSRM provided it
        const meters = first.summary && typeof first.summary.totalDistance === "number"
          ? first.summary.totalDistance
          : null;

        resolve(path.length >= 2 ? { path, meters } : null); // resolve with path and distance
      });
    } catch (e) {
      console.warn("OSRM failure:", e);                    // catch other unexpected errors
      resolve(null);                                       // resolve null on exception
    }
  });
}


/* ====================
   Multi-view cleanup
   ==================== */

function clearAllShownRoutes() {
  // Remove all multi-view polylines from the map and reset colorIndex.
  multiRouteLayers.forEach(o => {
    try { map.removeLayer(o.layer); } catch (e) {} // remove each stored polyline layer
  });
  multiRouteLayers = [];                           // reset list
  colorIndex = 0;                                  // start color cycle over
}


/* ==========================================================
   LINK MODE ROUTE SAVER + LEFT-SIDE (TOP-MIDDLE) TOOLBAR
   ========================================================== */

// keep this near the top of link-mode section
let routeHighlightLayer = null;           // legacy highlight layer (single route)
let routeHighlightLayers = {}; // { [routeName]: L.LayerGroup } maps route name to layer group on map
let editingRouteName = null;   // track which route is being edited

//  this layer will hold the "Start / End / Arrow" markers
let routeDirectionLayer = null; // shared layer group for start/end and arrow markers

// Simple helper to clear any start/end markers and the arrow for the current route
function clearRouteDirectionLayer() {
  if (routeDirectionLayer) {
    try { map.removeLayer(routeDirectionLayer); } catch (e) {} // remove entire group from map
    routeDirectionLayer = null;                                // reset reference
  }
}

// Helper that draws:
//  - a green "Start" point at the first coordinate
//  - a red "End" point at the last coordinate
//  - arrows in the middle of EACH segment
// latLngArray can be [[lat, lng], ...] or [{lat, lng}, ...]
// lineColor is the color of the route line so the arrow matches

function addRouteDirection(latLngArray, lineColor, parentLayerGroup) {
  // Draws start/end markers and direction arrows for a route.
  if (!Array.isArray(latLngArray) || latLngArray.length < 2) return; // need at least two points

  // Decide which layer group to use for helpers
  let layerGroup = parentLayerGroup;                 // prefer a parent group passed in
  if (!layerGroup) {
    if (!routeDirectionLayer) {
      routeDirectionLayer = L.layerGroup().addTo(map); // create shared group if not present
    } else {
      // clear old helpers but keep the group itself
      routeDirectionLayer.clearLayers();             // keep group but reset contents
    }
    layerGroup = routeDirectionLayer;                // use shared group
  }

  const startLatLng = latLngArray[0];                // first point in the route
  const endLatLng = latLngArray[latLngArray.length - 1]; // last point in the route

  // ----- Start marker (small green circle) -----
  L.circleMarker(startLatLng, {
    radius: 6,
    color: "green",
    weight: 2,
    fillColor: "#00c853",
    fillOpacity: 1
  }).addTo(layerGroup).bindTooltip("Start", { direction: "top" }); // label start

  // ----- End marker (small red circle) -----
  L.circleMarker(endLatLng, {
    radius: 6,
    color: "red",
    weight: 2,
    fillColor: "#d50000",
    fillOpacity: 1
  }).addTo(layerGroup).bindTooltip("End", { direction: "top" });   // label end

  const color = lineColor || "blue";                 // default arrow color if not specified

  // If PolylineDecorator is available, use it to place an arrow
  // in the middle of EACH segment.
  if (window.L && L.polylineDecorator && L.Symbol && L.Symbol.arrowHead) {
    for (let i = 1; i < latLngArray.length; i++) {
      const segment = [latLngArray[i - 1], latLngArray[i]]; // current line segment

      L.polylineDecorator(segment, {
        patterns: [{
          offset: "50%",   // middle of this segment
          repeat: 0,       // just one arrow on this segment
          symbol: L.Symbol.arrowHead({
            pixelSize: 14,
            pathOptions: {
              color: color,
              weight: 4,
              fillOpacity: 1
            }
          })
        }]
      }).addTo(layerGroup);
    }
    return; // done with the arrows
  }

  // ----- FALLBACK:  triangle arrows without plugin -----
  console.warn("Leaflet.PolylineDecorator not found – using simple triangles for each segment.");

  for (let i = 1; i < latLngArray.length; i++) {
    // previous and current point as Leaflet LatLngs
    const prev = L.latLng(latLngArray[i - 1][0], latLngArray[i - 1][1]); // start of segment
    const last = L.latLng(latLngArray[i][0], latLngArray[i][1]);         // end of segment

    const dx = last.lng - prev.lng;                                      // delta lon
    const dy = last.lat - prev.lat;                                      // delta lat
    const length = Math.sqrt(dx * dx + dy * dy) || 0.000001;             // segment length, avoid zero

    // Unit direction vector for this segment
    const ux = dx / length;
    const uy = dy / length;

    // Arrow head length is 30% of this segment
    const arrowLength = length * 0.3;

    // Base of the arrow head is a bit before the end point
    const baseLng = last.lng - ux * arrowLength;
    const baseLat = last.lat - uy * arrowLength;

    // Perpendicular vector for the triangle sides
    const px = -uy;
    const py = ux;
    const halfWidth = arrowLength * 0.4;

    const leftPoint  = [baseLat + py * halfWidth, baseLng + px * halfWidth];  // left base of triangle
    const rightPoint = [baseLat - py * halfWidth, baseLng - px * halfWidth];  // right base of triangle

    // Draw a triangle arrow pointing toward "last"
    L.polygon([leftPoint, [last.lat, last.lng], rightPoint], {
      color: color,
      fillColor: color,
      weight: 1,
      fillOpacity: 0.9
    }).addTo(layerGroup);
  }
}

function createLinkModeRouteBox() {
  // Build the top-middle Link Mode "Pickup Routes" control box.
  const old = document.getElementById("linkmode-route-box"); // remove old box if present
  if (old) old.remove();

  const box = document.createElement("div"); // main container for link mode UI
  box.id = "linkmode-route-box";
  Object.assign(box.style, {
    position: "fixed",
    top: "10px",
    left: "50%",
    transform: "translateX(-50%)",
    background: "white",
    border: "1px solid #888",
    borderRadius: "6px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.3)",
    padding: "8px",
    fontFamily: "Arial, sans-serif",
    fontSize: "13px",
    zIndex: "999999",
    minWidth: "360px",
    maxHeight: "480px",
    overflowY: "auto"
  });

  const title = document.createElement("div"); // heading label
  title.innerHTML = "<strong>Pickup Routes</strong>";
  box.appendChild(title);

  // --- BUTTON ROW 1 ---
  const btnRow = document.createElement("div");     // grid container for the top row of buttons
  btnRow.style.display = "grid";
  btnRow.style.gridTemplateColumns = "repeat(7, auto)"; // 6 old buttons + 1 export button
  btnRow.style.gap = "6px";
  btnRow.style.margin = "6px 0";

  const saveBtn = document.createElement("button"); // save current link-mode route
  saveBtn.innerText = "💾 Save";
  saveBtn.onclick = saveLinkModeRoute;

  const editBtn = document.createElement("button"); // open edit routes modal
  editBtn.innerText = "✏️ Edit";
  editBtn.onclick = startEditingRoute;

  const updateBtn = document.createElement("button"); // apply changes to an edited route
  updateBtn.innerText = "🆙 Update";
  updateBtn.disabled = true;                         // disabled until an edit session starts
  updateBtn.style.opacity = "0.6";
  updateBtn.onclick = updateEditedRoute;

  const clearLinksBtn = document.createElement("button"); // clear current linked pickups and lines
  clearLinksBtn.innerText = "❌ Clear";
  clearLinksBtn.onclick = clearCurrentLinks;

  const uploadBtn = document.createElement("button");     // import formatted XLSX routes into Link Mode
  uploadBtn.innerText = "📂 Upload";
  uploadBtn.onclick = openFormattedRoutesFileDialog;

  const snapBtn = document.createElement("button");       // toggle Link Mode snapping on/off
  snapBtn.innerText = window.__LINKMODE_SNAP_ON ? "Snap: On" : "Snap: Off";
  snapBtn.onclick = async () => {
    window.__LINKMODE_SNAP_ON = !window.__LINKMODE_SNAP_ON; // flip snap state
    snapBtn.innerText = window.__LINKMODE_SNAP_ON ? "Snap: On" : "Snap: Off"; // update label
    showSpinner(window.__LINKMODE_SNAP_ON ? "Snapping checked routes to roads..." : "Switching to straight lines...");
    try {
      await __redrawCheckedRoutesWithCurrentSnapMode();   // redraw existing visible routes based on new mode
    } finally {
      hideSpinner();
    }
  };

  // NEW: export all saved link-mode routes in Route Format (multi-sheet)
  const exportAllBtn = document.createElement("button"); // export multi-sheet Excel with all routes
  exportAllBtn.innerText = "⬇ Export";
  exportAllBtn.onclick = exportAllRoutesAsFormat;

  btnRow.appendChild(saveBtn);
  btnRow.appendChild(editBtn);
  btnRow.appendChild(updateBtn);
  btnRow.appendChild(clearLinksBtn);
  btnRow.appendChild(uploadBtn);
  btnRow.appendChild(snapBtn);
  btnRow.appendChild(exportAllBtn);
  box.appendChild(btnRow);

  // ================================
  //   COLLAPSIBLE SAVED ROUTES HEADER
  // ================================
  const savedHeader = document.createElement("div"); // header row wrapping title + collapse button
  savedHeader.style.display = "flex";
  savedHeader.style.alignItems = "center";
  savedHeader.style.justifyContent = "space-between";
  savedHeader.style.margin = "6px 0 4px 0";

  const savedTitle = document.createElement("strong");    // "Saved Routes" label
  savedTitle.innerText = "Saved Routes";

  const collapseBtn = document.createElement("button");   // button to hide/show the routes list
  collapseBtn.innerText = "Hide"; // start expanded
  collapseBtn.style.marginLeft = "8px";
  collapseBtn.style.padding = "2px 6px";
  collapseBtn.style.fontSize = "12px";

  // WORKING SHOW/HIDE LOGIC 
  collapseBtn.onclick = () => {
    const listDiv = document.getElementById("linkmode-route-list"); // routes list container
    if (!listDiv) return;

    if (listDiv.style.display === "none") {
      listDiv.style.display = "block";     // show list
      collapseBtn.innerText = "Hide";      // update label
    } else {
      listDiv.style.display = "none";      // hide list
      collapseBtn.innerText = "Show";      // update label
    }
  };

  savedHeader.appendChild(savedTitle);
  savedHeader.appendChild(collapseBtn);
  box.appendChild(savedHeader);

  const bulkRow = document.createElement("div");
    bulkRow.style.display = "flex";
    bulkRow.style.gap = "6px";
    bulkRow.style.margin = "4px 0";

    const displayAllBtn = document.createElement("button");
    displayAllBtn.innerText = "Display All Routes";
    displayAllBtn.title = "Show all saved routes on the map and check all boxes";
    displayAllBtn.onclick = async () => {
      await displayAllLinkModeRoutes();
    };

    const deleteAllBtn = document.createElement("button");
    deleteAllBtn.innerText = "Delete All Routes";
    deleteAllBtn.title = "Delete ALL saved routes from Link Mode";
    deleteAllBtn.onclick = () => {
      deleteAllLinkModeRoutes();
    };

    bulkRow.appendChild(displayAllBtn);
    bulkRow.appendChild(deleteAllBtn);
    box.appendChild(bulkRow);

  
  // ================================
  //   LIST CONTAINER 
  // ================================
  const listDiv = document.createElement("div"); // div that will hold each saved route row
  listDiv.id = "linkmode-route-list";
  listDiv.style.maxHeight = "240px";
  listDiv.style.overflowY = "auto";
  listDiv.style.display = "block"; // Start expanded
  box.appendChild(listDiv);

  // Add box and refresh list
  document.body.appendChild(box);          // attach the link mode box to the DOM
  refreshLinkModeRouteChecklist();         // populate with existing Link Mode routes
}


createLinkModeRouteBox();                  // immediately create the Link Mode UI when this file loads

function clearCurrentLinks() {
  // Reset current Link Mode selection and route line.
  if (!selectedPoints || selectedPoints.length === 0) {
    alert("No current links to clear.");   // nothing to clear
    return;
  }

  if (!confirm("Clear all current linked pickups and lines?")) return; // user confirmation

  // Clear any unsaved drawn route line
  if (typeof routeLine !== "undefined" && routeLine) {
    try { map.removeLayer(routeLine); } catch {}
    routeLine = null;
  }

  // Also clear the start/end markers + direction arrow
  clearRouteDirectionLayer();

  // Reset selection
  selectedPoints = [];

  // Update bottom-left stats box too
  if (typeof updateCurrentRouteStats === "function") {
    updateCurrentRouteStats();             // reset the capacity/time display
  }

  // Optionally clear highlights if pickups change color when selected
  if (typeof resetPickupHighlights === "function") {
    resetPickupHighlights();               // back to default marker styling
  }

  alert("All current links cleared. A new route can be started.");
}


function editSelectedRoute() {
  // Legacy helper: edit a route picked from a dropdown with id "savedLinkRoutes".
  const select = document.getElementById("savedLinkRoutes"); // old select element
  const name = select.value;                                // selected route name
  if (!name || name === "none") {
    alert("Select a route first to edit.");
    return;
  }

  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]"); // link mode routes
  const route = routes.find(r => r.name === name);                           // match by name
  if (!route) {
    alert("Could not find that route in saved data.");
    return;
  }

  alert(`Editing route "${name}". Re-link pickups in Link Mode as needed.`);

  // Load the route visually first
  loadSavedLinkModeRoute();                             // draw selected route on map

  // Prepare editing mode
  window.editingRouteName = name;                       // remember which route is being edited
  window.selectedPoints = route.stops.map(s => ({
    Latitude: s.lat,
    Longitude: s.lon,
    demand: s.students,
    "Road Nam": s.road,
    //  carry segment info into selectedPoints so it is not lost
    "Road Segment Id": s.segmentId || s["Road Segment Id"] || "",
    "Road Segment Name": s.segmentName || s["Road Segment Name"] || s.road || ""
  }));

  // visually toggle link mode (if a Link Mode switch is present)
  if (typeof enableLinkMode === "function") enableLinkMode(true);
}


/* -----------------------------------
   REFRESH SAVED ROUTES CHECKLIST (UI)
   ----------------------------------- */

function refreshLinkModeRouteChecklist() {
  // Rebuild the list of saved Link Mode routes with checkboxes and delete buttons.
  const listDiv = document.getElementById("linkmode-route-list"); // container for route rows
  if (!listDiv) return;
  listDiv.innerHTML = "";                                         // clear previous contents

  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  if (!routes.length) {
    listDiv.innerHTML = "<em>No saved routes yet.</em>";          // empty message
    return;
  }

  routes.forEach((route, idx) => {
    const row = document.createElement("div");                     // one row per route
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.justifyContent = "space-between";
    row.style.marginBottom = "4px";

    const left = document.createElement("div");                    // left side: checkbox + label
    left.style.display = "flex";
    left.style.alignItems = "center";
    left.style.gap = "6px";

    const color = route.color || ROUTE_COLORS[idx % ROUTE_COLORS.length]; // color used for this route

    const chk = document.createElement("input");                   // main visibility checkbox
    chk.type = "checkbox";
    chk.dataset.name = route.name;                                // store route name on checkbox
    chk.onchange = async (e) => { await toggleRouteVisibility(route, e.target.checked); }; // draw/hide route on toggle

    // Work out capacity (total students) for this route
    const totalStudents = (route.totalStudents != null)
      ? route.totalStudents
      : (Array.isArray(route.stops)
        ? route.stops.reduce((sum, s) => {
            const n = parseInt(s.students || 0);
            return sum + (isNaN(n) ? 0 : n);
          }, 0)
        : 0);

    const stopsText = route.totalStops != null
      ? route.totalStops
      : (Array.isArray(route.stops) ? route.stops.length : 0); // count stops

    // recompute Euclidean distance & duration so imported routes are correct
    const stats = computeRouteEuclideanStatsForDisplay(route); // fresh straight miles/time
    const straightMiles = stats.milesText;
    const straightDuration = stats.durationText;

    const roadMiles = route.roadMiles || null;           // use stored road stats if present
    const roadDuration = route.roadDuration || null;

    const label = document.createElement("label");       // label showing route stats
    let text = `${route.name} (Euclidean: ${stopsText} stops, ${totalStudents} students, ${straightMiles} mi, ~${straightDuration})`;
    if (roadMiles) {
      const rdDur = roadDuration || straightDuration;
      text += `\n(Road distance: ${roadMiles} mi, ~${rdDur})`;
    }
    label.textContent = text;
    label.style.color = color;                           // color text to match route line
    label.style.cursor = "pointer";
    label.style.whiteSpace = "pre-line";                 // allow second line to wrap

    // Clicking the name toggles the route visibility checkbox
    label.onclick = async () => {
      chk.checked = !chk.checked;                        // toggle checkbox
      await toggleRouteVisibility(route, chk.checked);   // redraw/hide route accordingly
    };

    left.appendChild(chk);
    left.appendChild(label);
    row.appendChild(left);

    const right = document.createElement("div");         // right side: delete button
    right.style.display = "flex";
    right.style.gap = "4px";

    // Keep the delete button
    const delBtn = document.createElement("button");     // small trash icon button
    delBtn.innerText = "🗑";
    delBtn.title = "Delete this route";
    delBtn.style.border = "none";
    delBtn.style.background = "transparent";
    delBtn.style.cursor = "pointer";
    delBtn.onclick = () => deleteRoute(route.name);      // remove route on click

    right.appendChild(delBtn);
    row.appendChild(right);

    listDiv.appendChild(row);                            // attach this route row to list
  });
}


/* -----------------------------
   EDIT MODE PICKUP SELECTION UI
   ----------------------------- */

function chooseRouteToEdit(name) {
  // Simple helper to select a route for editing by its name.
  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  const route = routes.find(r => r.name === name);     // look up route by name
  if (!route) return alert("Route not found.");

  editingRouteName = name;                             // mark this route as the one being edited
  selectedPoints = route.stops.map(s => ({
    Latitude: s.lat,
    Longitude: s.lon,
    demand: s.students,
    RoadName: s.road,
    // NEW: keep segment fields with the selected points
    "Road Segment Id": s.segmentId || s["Road Segment Id"] || "",
    "Road Segment Name": s.segmentName || s["Road Segment Name"] || s.road || ""
  }));

  alert(`Editing route "${name}". Click on pickup points to add or remove them, then click 🆙 Update when done.`);

  const updateBtn = document.querySelector("#linkmode-route-box	button:nth-child(3)"); // locate Update button by position
  if (updateBtn) {
    updateBtn.disabled = false;                      // enable update button
    updateBtn.style.opacity = "1.0";
  }

  // Visually highlight all selected pickup markers
  highlightSelectedPickups();                        // mark existing stops in green

  // Enable interactive toggle for all pickup markers
  if (typeof pickupMarkersLayer !== "undefined") {
    pickupMarkersLayer.eachLayer(marker => {
      marker.on("click", () => togglePickupSelection(marker)); // clicking a marker toggles selection
    });
  }

  // draw the existing route line in the edit context
  toggleRouteVisibility(route, true);
}

function togglePickupSelection(marker) {
  // Toggle a single pickup marker in or out of the current edited route.
  if (!editingRouteName) return;                     // only meaningful during edit mode
  if (!marker || !marker.getLatLng) return;

  const lat = marker.getLatLng().lat;                // marker latitude
  const lon = marker.getLatLng().lng;                // marker longitude

  // check if already selected
  const existingIdx = selectedPoints.findIndex(
    p => Math.abs(p.Latitude - lat) < 1e-6 && Math.abs(p.Longitude - lon) < 1e-6
  );

  if (existingIdx >= 0) {
    // deselect this point
    selectedPoints.splice(existingIdx, 1);           // remove from selected list
    marker.setStyle({ fillColor: "gray", color: "gray" }); // visually dim it
  } else {
    // select it, with real students from pickupRows if possible
    const studentsForThisPickup = lookupStudentsFromPickupRows(lat, lon); // look up demand
    selectedPoints.push({
      Latitude: lat,
      Longitude: lon,
      demand: studentsForThisPickup,
      students: studentsForThisPickup
    });
    marker.setStyle({ fillColor: "#00cc00", color: "white" }); // highlight green
  }

  // Update the bottom-left stats while editing
  if (typeof updateCurrentRouteStats === "function") {
    updateCurrentRouteStats();
  }
}

function highlightSelectedPickups() {
  // Go through all pickup markers and set colors based on whether they are selected.
  if (typeof pickupMarkersLayer === "undefined") return;

  pickupMarkersLayer.eachLayer(marker => {
    const lat = marker.getLatLng().lat;
    const lon = marker.getLatLng().lng;
    const isSelected = selectedPoints.some(
      p => Math.abs(p.Latitude - lat) < 1e-6 && Math.abs(p.Longitude - lon) < 1e-6
    );

    if (marker.setStyle) {
      marker.setStyle({
        fillColor: isSelected ? "#00cc00" : "gray",
        color: isSelected ? "white" : "gray"
      });
    }
  });
}


/* ===================================
   LINK MODE SAVE / LOAD / UPDATE DATA
   =================================== */

// Helpers for Route Format export (distance, time & segment-info)

const EXPORT_AVG_SPEED_MPH = 25;              // assumed average bus speed used for time estimates
const EXPORT_SERVICE_SEC_PER_STUDENT = 10;    // 10 seconds per student for boarding/alighting

function export_haversineMiles(lat1, lon1, lat2, lon2) {
  // Haversine distance in miles between two lat/lon points for export.
  if (
    lat1 == null || lon1 == null ||
    lat2 == null || lon2 == null ||
    isNaN(lat1) || isNaN(lon1) ||
    isNaN(lat2) || isNaN(lon2)
  ) {
    return 0;
  }
  const R = 3958.8; // miles (Earth radius)
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function export_secondsToHMS(totalSeconds) {
  // Convert a total number of seconds into "HH:MM:SS" text.
  totalSeconds = Math.round(totalSeconds || 0);
  if (!isFinite(totalSeconds) || totalSeconds <= 0) return "00:00:00";
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = n => (n < 10 ? "0" + n : "" + n);
  return pad(h) + ":" + pad(m) + ":" + pad(s);
}

// Normalize/collect segment fields from any object (pickup row or route stop)
function extractSegmentFieldsFromPoint(p) {
  // Pull out a consistent set of road segment fields from a raw object.
  if (!p) {
    return {
      roadSegmentId: "",
      roadSegmentName: "",
      roadSegmentStartLat: undefined,
      roadSegmentStartLong: undefined,
      roadSegmentEndLat: undefined,
      roadSegmentEndLong: undefined,
      roadType: "",
      roadType2: "",
      roadSegmentLengthMiles: undefined
    };
  }

  function firstDefined() {
    // helper that returns the first non-empty value among several field names
    for (let i = 0; i < arguments.length; i++) {
      const key = arguments[i];
      if (key in p && p[key] != null && p[key] !== "") {
        return p[key];
      }
    }
    return undefined;
  }

  const segId = firstDefined(
    "Road Segment Id",
    "Road Segment ID",
    "Segment Id",
    "Segment ID",
    "segmentId",
    "segId"
  );

  const segName = firstDefined(
    "Road Segment Name",
    "Segment Name",
    "Road Name",
    "RoadName",
    "roadSegmentName",
    "roadName",
    "road"
  );

  const startLat = parseFloat(firstDefined(
    "Road Segment Start Lat.",
    "Road Segment Start Lat",
    "segmentStartLat",
    "segment_start_lat",
    "segmentStartLatitude"
  ));

  const startLon = parseFloat(firstDefined(
    "Road Segment Start Long.",
    "Road Segment Start Long",
    "segmentStartLon",
    "segment_start_lon",
    "segmentStartLongitude"
  ));

  const endLat = parseFloat(firstDefined(
    "Road Segment End Lat.",
    "Road Segment End Lat",
    "segmentEndLat",
    "segment_end_lat",
    "segmentEndLatitude"
  ));

  const endLon = parseFloat(firstDefined(
    "Road Segment End Long.",
    "Road Segment End Long",
    "segmentEndLon",
    "segment_end_lon",
    "segmentEndLongitude"
  ));

  const roadType1 = firstDefined("Road Type", "RoadType", "roadType");
  const roadType2 = firstDefined("Road Type 2", "roadType2");

  // length in miles – try miles first, then meters
  let lengthMiles = undefined;

  let lengthMilesRaw = firstDefined(
    "Road Segment Length (in miles)",
    "segmentLengthMiles",
    "segment_length_miles",
    "segmentLength"
  );
  if (lengthMilesRaw != null && lengthMilesRaw !== "") {
    const num = parseFloat(lengthMilesRaw);
    if (!isNaN(num)) lengthMiles = num;
  }

  if (lengthMiles == null) {
    let lengthMetersRaw = firstDefined(
      "Road Segment Length (meters)",
      "segmentLengthMeters"
    );
    if (lengthMetersRaw != null && lengthMetersRaw !== "") {
      const m = parseFloat(lengthMetersRaw);
      if (!isNaN(m)) lengthMiles = m / 1609.34;
    }
  }

  return {
    roadSegmentId: segId || "",
    roadSegmentName: segName || "",
    roadSegmentStartLat: isNaN(startLat) ? undefined : startLat,
    roadSegmentStartLong: isNaN(startLon) ? undefined : startLon,
    roadSegmentEndLat: isNaN(endLat) ? undefined : endLat,
    roadSegmentEndLong: isNaN(endLon) ? undefined : endLon,
    roadType: roadType1 || "",
    roadType2: roadType2 || "",
    roadSegmentLengthMiles: lengthMiles
  };
}

// original helper, still used many places
function haversineMeters(lat1, lon1, lat2, lon2) {
  // Haversine distance in meters between two geographic points.
  const R = 6371000;                        // Earth radius in meters
  const toRad = x => (x * Math.PI) / 180;   // degrees -> radians
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Look up how many students are at this (lat, lon) from pickupRows
function lookupStudentsFromPickupRows(lat, lon) {
  // Use pickupRows to retrieve the number of students at a specific coordinate.
  if (!Array.isArray(window.pickupRows)) return 0;    // if pickupRows is missing, treat as zero

  const row = window.pickupRows.find(r => {
    const rLat = parseFloat(r.Latitude || r.latutude || r.lat || r.Lat);
    const rLon = parseFloat(r.Longitude || r.longitude || r.lon || r.Long);
    return (
      !isNaN(rLat) && !isNaN(rLon) &&
      Math.abs(rLat - lat) < 1e-5 &&
      Math.abs(rLon - lon) < 1e-5
    );
  });

  if (!row) return 0;                               // no matching pickup row

  const raw =
    row.demand ?? 
    row.Demand ?? 
    row.students ?? 
    row.Students ?? 
    row["No. of Stuents"] ?? 
    row["No. of Students"] ?? 
    0;

  const n = parseInt(raw, 10);                      // parse as integer
  return isNaN(n) ? 0 : n;                          // return 0 if NaN
}

// Unified helper to get students from any selected point
function getStudentsFromSelectedPoint(p) {
  // Inspect a selected point object and determine the student count.
  if (!p) return 0;

  const lat = parseFloat(
    p.lat || p.latitude || p.latutude || p.Latitude
  );
  const lon = parseFloat(
    p.lng || p.lon || p.longitude || p.Longitude
  );

  let raw =
    p.demand ?? 
    p.Demand ?? 
    p.students ?? 
    p.Students ?? 
    p["No. of Stuents"] ?? 
    p["No. of Students"];

  let n = parseInt(raw, 10);

  // If missing / NaN / <= 0, fall back to pickupRows by coordinate
  if (isNaN(n) || n <= 0) {
    if (!isNaN(lat) && !isNaN(lon)) {
      n = lookupStudentsFromPickupRows(lat, lon); // use global pickupRows as backup
    } else {
      n = 0;
    }
  }

  return isNaN(n) ? 0 : n;
}

// Recompute Euclidean miles + simple time from a route object
function computeRouteEuclideanStatsForDisplay(route) {
  // Derive straight-line miles and a simple duration estimate for a route.
  if (!route) {
    return { milesText: "0.00", durationText: "0 min" };
  }

  let coords = [];                                   // normalized list of [lat,lng]

  // Prefer coords array if present
  if (Array.isArray(route.coords) && route.coords.length >= 2) {
    coords = route.coords
      .map(c => {
        if (!Array.isArray(c) || c.length < 2) return null;
        const lat = parseFloat(c[0]);
        const lon = parseFloat(c[1]);
        return (isFinite(lat) && isFinite(lon)) ? [lat, lon] : null;
      })
      .filter(Boolean);
  }

  // Fallback to stops if coords are missing/bad
  if ((!coords || coords.length < 2) && Array.isArray(route.stops) && route.stops.length >= 2) {
    coords = route.stops
      .map(s => {
        const lat = parseFloat(s.lat || s.latitude || s.Latitude);
        const lon = parseFloat(s.lon || s.longitude || s.Longitude);
        return (isFinite(lat) && isFinite(lon)) ? [lat, lon] : null;
      })
      .filter(Boolean);
  }

  // If still nothing usable, fall back to stored values
  if (!coords || coords.length < 2) {
    return {
      milesText: route.distanceMiles != null ? String(route.distanceMiles) : "0.00",
      durationText: route.duration != null ? String(route.duration) : "0 min"
    };
  }

  let totalMeters = 0;                               // sum of segment distances
  for (let i = 1; i < coords.length; i++) {
    totalMeters += haversineMeters(
      coords[i - 1][0], coords[i - 1][1],
      coords[i][0], coords[i][1]
    );
  }

  const milesNumber = totalMeters / 1609.34;         // convert meters to miles
  const milesText = milesNumber.toFixed(2);          // format as string

  const avgSpeedMph = 25;                            // assumed bus speed
  const minutes = milesNumber > 0 ? Math.round((milesNumber / avgSpeedMph) * 60) : 0;

  let durationText = "0 min";
  if (minutes > 0) {
    durationText = minutes < 60
      ? `${minutes} min`
      : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`; // convert minutes to hr+min
  }

  return { milesText, durationText };
}

// This helper keeps the bottom-left "current capacity" box
// showing live capacity, Euclidean distance, and simple time.
// start of task #87 referenced Claude.AI
function updateCurrentRouteStats() {
  // Recompute and display current Link Mode route stats in the bottom-left box.
  const box = document.querySelector(".student-counter"); // bottom-left stats container
  if (!box) return;

  // Use selectedPoints if it exists, otherwise fall back to window.selectedPoints
  const pts = Array.isArray(selectedPoints)
    ? selectedPoints
    : (Array.isArray(window.selectedPoints) ? window.selectedPoints : []);


  if (!pts || pts.length === 0) {
    // No current route, show zeros
    box.innerHTML =
      "<strong>Students on Bus:</strong> 0" +
      "<br><strong>Distance:</strong> 0.00 mi" +
      "<br><strong>Time:</strong> 0 min";
    return;
  }

  let totalStudents = 0;                            // counter for students on current route
  const coords = [];                                // list of [lat,lng] for distance
  let capacityList = "";                            // text showing last few stop contributions

  // Go through each pickup on the current route
  pts.forEach((p, idx) => {
    const lat = parseFloat(p.lat || p.latitude || p.latutude || p.Latitude);
    const lon = parseFloat(p.lng || p.lon || p.longitude || p.Longitude);

    // Keep track of the coordinates for distance calculations
    if (!isNaN(lat) && !isNaN(lon)) {
      coords.push([lat, lon]);
    }

    // Use the unified helper so all fields / fallback logic are respected
    const n = getStudentsFromSelectedPoint(p);      // students at this pickup
    totalStudents += n;                             // add to total

    // Show the last 5 stops with a running capacity summary
    if (idx >= pts.length - 5) {
      const pickupName =
        p["Pickup Point Name"] ||
        p.RoadName ||
        p["Road Nam"] ||
        `P${idx + 1}`;

      capacityList += `<br>${pickupName}: +${n} → <strong>${totalStudents}</strong>`;
    }
  });

  // Compute Euclidean distance along the route
  let totalMeters = 0;
  for (let i = 1; i < coords.length; i++) {
    totalMeters += haversineMeters(
      coords[i - 1][0], coords[i - 1][1],
      coords[i][0], coords[i][1]
    );
  }
  const miles = (totalMeters / 1609.34).toFixed(2); // straight-line miles

  // Simple time estimate assuming 25 mph
  const avgSpeedMph = 25;
  const minutes = Math.round((parseFloat(miles) / avgSpeedMph) * 60); // approximate travel time
  const timeText = minutes < 60
    ? minutes + " min"
    : Math.floor(minutes / 60) + " hr " + (minutes % 60) + " min";

  // Update the bottom-left box with totals plus the last-5-stops breakdown
  box.innerHTML =
    "<strong>Current Route</strong>" +
    "<br><strong>Total Students:</strong> " + totalStudents +
    "<br><strong>Distance:</strong> " + miles + " mi" +
    "<br><strong>Time:</strong> " + timeText +
    "<br><small style='color:#666'>" + capacityList + "</small>";
}
//end of task #87

function saveLinkModeRoute() {
  // Save the current Link Mode route (selectedPoints) into localStorage["linkModeRoutes"],
  // and export it as a formatted Excel workbook based on the "School Bus Routes - Format".
  if (!selectedPoints || selectedPoints.length < 2) {
    alert("No linked route found. Turn on Link Mode and select pickups first.");
    return;
  }

  let name = window.editingRouteName || prompt("Enter a name for this route:"); // reuse existing name if editing
  if (!name) return;

  const saved = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");     // current saved link-mode routes

  // If editing, remove the old version first
  const existingIndex = saved.findIndex(r => r.name === name);
  if (existingIndex >= 0) saved.splice(existingIndex, 1);

  // --- Build stops from current selected points ---
  const routeStops = selectedPoints.map((p, i) => {
    const lat = parseFloat(p.latutude || p.Latitude);         // route stop latitude
    const lon = parseFloat(p.longitude || p.Longitude);       // route stop longitude
    const studentsVal = getStudentsFromSelectedPoint(p);      // student count per stop

    // pull road basics
    const roadName = p.RoadName || p["Road Nam"] || p["Road Name"] || "Unknown";

    // pull any existing segment fields from the pickup row (if assigned)
    const segId = p["Road Segment Id"] || p.segmentId || "";
    const segName = p["Road Segment Name"] || p.segmentName || roadName;
    const segStartLatRaw = p["Road Segment Start Lat."];
    const segStartLonRaw = p["Road Segment Start Long."];
    const segEndLatRaw   = p["Road Segment End Lat."];
    const segEndLonRaw   = p["Road Segment End Long."];
    const segLengthMetersRaw = p["Road Segment Length (meters)"];
    const segLengthMeters = parseFloat(segLengthMetersRaw);
    const segLengthMiles = isFinite(segLengthMeters)
      ? (segLengthMeters / 1609.34).toFixed(4)
      : "";

    const roadType = p["Road Type"] || p.roadType || "";

    return {
      stopNum: i + 1,                                           // 1-based stop index
      lat,
      lon,
      students: studentsVal,                                    // number of students at this stop
      road: roadName,
      address: p.Address || p["Pickup Address"] || "",
      school: p.School || p["School Name"] || "",
      district: p.District || p["District Name"] || "",
      notes: p.Notes || "",
      // keep segment info with the stop so exports/imports can round-trip
      segmentId: segId || "",
      segmentName: segName || "",
      segmentStartLat: isFinite(parseFloat(segStartLatRaw)) ? parseFloat(segStartLatRaw) : null,
      segmentStartLon: isFinite(parseFloat(segStartLonRaw)) ? parseFloat(segStartLonRaw) : null,
      segmentEndLat:   isFinite(parseFloat(segEndLatRaw)) ? parseFloat(segEndLatRaw) : null,
      segmentEndLon:   isFinite(parseFloat(segEndLonRaw)) ? parseFloat(segEndLonRaw) : null,
      roadType: roadType,
      segmentLengthMiles: segLengthMiles
    };
  }).filter(s => !isNaN(s.lat) && !isNaN(s.lon));              // keep only valid coordinates

  if (routeStops.length < 2) {
    alert("Not enough valid stops to save a route.");
    return;
  }

  // --- Calculate total distance (Euclidean), duration, and capacity ---
  let totalMeters = 0;
  for (let i = 1; i < routeStops.length; i++) {
    totalMeters += haversineMeters(
      routeStops[i - 1].lat,
      routeStops[i - 1].lon,
      routeStops[i].lat,
      routeStops[i].lon
    );
  }
  const totalMiles = (totalMeters / 1609.34).toFixed(2);             // miles across the route

  const avgSpeedMph = 25;                                            // assumed travel speed
  const minutes = Math.round((totalMiles / avgSpeedMph) * 60);       // travel time in minutes
  const durationText =
    minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;

  const totalStudents = routeStops.reduce((sum, s) => {
    const n = parseInt(s.students || 0);
    return sum + (isNaN(n) ? 0 : n);
  }, 0);

  // --- Assign a color ---
  const color = ROUTE_COLORS[colorIndex % ROUTE_COLORS.length];      // color for this route
  colorIndex++;

  // --- Save to localStorage ---
  saved.push({
    name,
    color,
    coords: routeStops.map(r => [r.lat, r.lon]),                     // coordinates of route
    stops: routeStops,                                               // full stop objects
    totalStops: routeStops.length,
    totalStudents,
    distanceMiles: totalMiles,   // Euclidean miles
    duration: durationText,
    timestamp: new Date().toLocaleString()
  });
  localStorage.setItem("linkModeRoutes", JSON.stringify(saved));     // persist Link Mode routes

  // --- Export to Excel in "School Bus Routes - Format" layout (single route) ---
  if (typeof XLSX !== "undefined") {
    const stops = routeStops;                                       // local alias

    // per-route "Lakeview / Amish" counts (based on school name text)
    let totalLakeviewPickupPoints = 0;
    let totalLakeviewStudents = 0;
    let totalAmishPickupPoints = 0;
    let totalAmishStudents = 0;

    stops.forEach(s => {
      const studentsNum = Number(s.students || 0) || 0;
      const schoolName = (s.school || "").toLowerCase();
      if (schoolName.indexOf("lakeview") !== -1) {
        totalLakeviewPickupPoints++;
        totalLakeviewStudents += studentsNum;
      } else if (schoolName.indexOf("amish") !== -1) {
        totalAmishPickupPoints++;
        totalAmishStudents += studentsNum;
      }
    });

    const routeDistanceMiles = parseFloat(totalMiles) || 0;          // numeric miles for route
    const routeTravelSeconds = routeDistanceMiles / EXPORT_AVG_SPEED_MPH * 3600; // travel time in seconds
    const routeServiceSeconds = stops.reduce((acc, s) => {
      const studentsNum = Number(s.students || 0) || 0;
      return acc + studentsNum * EXPORT_SERVICE_SEC_PER_STUDENT;     // accumulate service time
    }, 0);
    const routeTotalSeconds = routeTravelSeconds + routeServiceSeconds; // total time

    // depot lat/lon if available from globals
    const depotLat =
      window.depotLat ||
      window.depotLatitude ||
      (window.depotMarker && window.depotMarker.getLatLng().lat) ||
      "";
    const depotLon =
      window.depotLon ||
      window.depotLongitude ||
      (window.depotMarker && window.depotMarker.getLatLng().lng) ||
      "";

    const sheetData = [];                                           // 2D array representing rows

    // Row 1: blank
    sheetData.push([]);

    // Row 2: header labels
    sheetData.push([
      "",
      "Depot Lat",
      "Depot Long",
      "Total Lakeview Pickup Points",
      "Total Lakeview Students",
      "Total Amish Pickup Points",
      "Total Amish students",
      "",
      "",
      "Total Trvel Time",
      "Total Vehicles",
      "Max. Capacity",
      "Max. Distance"
    ]);

    // Row 3: header values (for this single route)
    sheetData.push([
      "",
      depotLat || "",
      depotLon || "",
      totalLakeviewPickupPoints || 0,
      totalLakeviewStudents || 0,
      totalAmishPickupPoints || 0,
      totalAmishStudents || 0,
      "",
      "",
      export_secondsToHMS(routeTravelSeconds),
      1, // one vehicle in this export
      "",
      routeDistanceMiles.toFixed(2)
    ]);

    // Row 4: blank
    sheetData.push([]);

    // Row 5: route summary
    sheetData.push([
      "Route:",
      1,
      "Total Pickup Points:",
      stops.length,
      "Total Students:",
      totalStudents,
      "Service Time/Student:",
      "10.0 seconds"
    ]);

    // Row 6: time summary
    sheetData.push([
      "",
      "Travel Time:",
      export_secondsToHMS(routeTravelSeconds),
      "Service Time:",
      export_secondsToHMS(routeServiceSeconds),
      "Total Travel Time:",
      export_secondsToHMS(routeTotalSeconds)
    ]);

    // Row 7: header row  like the template
    sheetData.push([
      "Pickup Point Index",
      "No. of Stuents",
      "Lat",
      "Long ",
      "Pickup Point",
      "School",
      "Travel Time",
      "Service Time",
      "Stopoff Time",
      "",
      "Road Segment Id",
      "Road Segment Name",
      "Road Segment Start Lat.",
      "Road Segment Start Long.",
      "Road Segment End Lat.",
      "Road Segment Start Long.",
      "Road Type",
      "Road Type",
      "Road Segment Length (in miles)"
    ]);

    // Rows 8+: one row per stop
    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];                               // current stop
      const prev = i > 0 ? stops[i - 1] : null;         // previous stop for leg distance

      let legMiles = 0;
      if (prev) {
        legMiles = export_haversineMiles(prev.lat, prev.lon, s.lat, s.lon); // leg distance
      }

      const travelSec = legMiles / EXPORT_AVG_SPEED_MPH * 3600;             // travel seconds for leg
      const studentsNum = Number(s.students || 0) || 0;                      // students at this stop
      const serviceSec = studentsNum * EXPORT_SERVICE_SEC_PER_STUDENT;       // service seconds
      const stopoffSec = travelSec + serviceSec;                             // combined time

      const seg = extractSegmentFieldsFromPoint(s);                          // segment info

      sheetData.push([
        i + 1,
        studentsNum || "",
        s.lat != null ? Number(s.lat) : "",
        s.lon != null ? Number(s.lon) : "",
        s.address || s.road || "",
        s.school || "",
        export_secondsToHMS(travelSec),
        export_secondsToHMS(serviceSec),
        export_secondsToHMS(stopoffSec),
        "",
        seg.roadSegmentId || "",
        seg.roadSegmentName || (s.road || ""),
        seg.roadSegmentStartLat || "",
        seg.roadSegmentStartLong || "",
        seg.roadSegmentEndLat || "",
        seg.roadSegmentEndLong || "",
        seg.roadType || "",
        seg.roadType2 || "",
        seg.roadSegmentLengthMiles != null
          ? Number(seg.roadSegmentLengthMiles)
          : ""
      ]);
    }

    const wb = XLSX.utils.book_new();                    // new Excel workbook
    const ws = XLSX.utils.aoa_to_sheet(sheetData);       // convert data to worksheet
    XLSX.utils.book_append_sheet(wb, ws, "Route");       // name sheet "Route"
    XLSX.writeFile(wb, `${name}.xlsx`);                  // save workbook as route name
  }

  alert(`Saved route "${name}" (${routeStops.length} stops, ${totalStudents} students, ${totalMiles} mi, ~${durationText}).`);

  // --- Clear the current route after saving ---
  // Remove drawn route lines
  if (typeof routeHighlightLayers === "object") {
    Object.values(routeHighlightLayers).forEach(layer => {
      try { map.removeLayer(layer); } catch {}
    });
    routeHighlightLayers = {};
  }
  // Remove any single routeLine still on map
  if (typeof routeLine !== "undefined" && routeLine) {
    try { map.removeLayer(routeLine); } catch {}
    routeLine = null;
  }

  // Also clear Start/End markers + arrow
  clearRouteDirectionLayer();

  // Reset selected points
  window.selectedPoints = [];
  if (typeof updateCurrentRouteStats === "function") {
    updateCurrentRouteStats();
  }

  // turn off Link Mode if it is on
  if (typeof enableLinkMode === "function") {
    try { enableLinkMode(false); } catch (e) { console.warn("Could not disable Link Mode after saving:", e); }
  }

  // Disable update/edit mode if it was active
  window.editingRouteName = null;
  const updateBtn = document.querySelector("#linkmode-route-box button:nth-child(3)");
  if (updateBtn) {
    updateBtn.disabled = true;
    updateBtn.style.opacity = "0.6";
  }

  refreshLinkModeRouteChecklist();                      // refresh list so new stats show up
}


function loadSavedLinkModeRoute() {
  // Legacy function that loads a route from a select element "savedLinkRoutes"
  // and draws it on the map with dashed polyline and mini stop markers.
  const select = document.getElementById("savedLinkRoutes");        // dropdown for routes
  const multiView = document.getElementById("linkmode-multiview")?.checked; // multi-view flag
  const name = select.value;
  if (!name || name === "none") return;

  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  const route = routes.find(r => r.name === name);      // find by name
  if (!route) {
    alert("Route not found in saved data.");
    return;
  }

  if (!multiView) {
    // clear existing route highlight layers in single-view mode
    Object.values(routeHighlightLayers).forEach(layer => {
      try { map.removeLayer(layer); } catch {}
    });
    routeHighlightLayers = {};
  }

  // Assign color
  const color = route.color || ROUTE_COLORS[colorIndex % ROUTE_COLORS.length];
  colorIndex++;

  const routeLayer = L.layerGroup().addTo(map);          // group to hold line + markers

  const line = L.polyline(route.coords, {
    color,
    weight: 5,
    opacity: 0.9,
    dashArray: "6,4"
  }).addTo(routeLayer);

  // Tooltip summary
  line.bindTooltip(
    `${route.name}<br>${route.totalStops} stops<br>${route.distanceMiles} mi (~${route.duration})`,
    { direction: "top", permanent: false }
  );

  // Add mini markers for each stop
  if (Array.isArray(route.stops)) {
    route.stops.forEach(s => {
      const marker = L.circleMarker([s.lat, s.lon], {
        radius: 6,
        fillColor: color,
        color: "white",
        weight: 2,
        opacity: 1,
        fillOpacity: 0.9
      }).addTo(routeLayer);
      marker.bindTooltip(`Stop #${s.stopNum}<br>${s.road}<br>${s.students} students`);
    });
  }

  // Also show where this route starts, ends, and which direction it runs
  addRouteDirection(route.coords, color, routeLayer);

  routeHighlightLayers[route.name] = routeLayer;         // store for later removal
  map.fitBounds(line.getBounds(), { padding: [30, 30] }); // zoom to route

  select.selectedIndex = 0;                              // reset select to default
}

async function displayAllLinkModeRoutes() {
  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  if (!routes.length) {
    alert("No saved routes to display.");
    return;
  }

  // Clear any existing highlighted routes first
  if (routeHighlightLayers && typeof routeHighlightLayers === "object") {
    Object.values(routeHighlightLayers).forEach(layer => {
      try { map.removeLayer(layer); } catch (e) {}
    });
    routeHighlightLayers = {};
  }

  // If snapping to roads is enabled, show a spinner while we do OSRM calls
  const useSnap = !!window.__LINKMODE_SNAP_ON;
  if (useSnap) {
    showSpinner("Drawing all routes" + (useSnap ? " snapped to roads..." : "..."));
  }

  try {
    // Draw each route once
    for (const r of routes) {
      await toggleRouteVisibility(r, true);
    }

    // After drawing, check all the route checkboxes in the list so
    // the user can uncheck the ones they don't want.
    const listDiv = document.getElementById("linkmode-route-list");
    if (listDiv) {
      const checks = listDiv.querySelectorAll('input[type="checkbox"][data-name]');
      checks.forEach(chk => {
        chk.checked = true;
      });
    }
  } finally {
    if (useSnap) {
      hideSpinner();
    }
  }
}

// Delete ALL saved Link Mode routes and clear them off the map
function deleteAllLinkModeRoutes() {
  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  if (!routes.length) {
    alert("No saved routes to delete.");
    return;
  }

  if (!confirm("Delete ALL saved Link Mode routes permanently?")) {
    return;
  }

  // Remove saved data
  localStorage.removeItem("linkModeRoutes");

  // Remove any drawn route highlight layers
  if (routeHighlightLayers && typeof routeHighlightLayers === "object") {
    Object.values(routeHighlightLayers).forEach(layer => {
      try { map.removeLayer(layer); } catch (e) {}
    });
    routeHighlightLayers = {};
  }

  // Also clear the start/end + arrow helpers if present
  if (typeof clearRouteDirectionLayer === "function") {
    clearRouteDirectionLayer();
  }

  // Optionally remove routeLine if one is up
  if (typeof routeLine !== "undefined" && routeLine) {
    try { map.removeLayer(routeLine); } catch (e) {}
    routeLine = null;
  }

  // Refresh the Saved Routes checklist UI to show it's empty
  if (typeof refreshLinkModeRouteChecklist === "function") {
    refreshLinkModeRouteChecklist();
  }

  alert("All saved Link Mode routes have been deleted.");
}


/* ----------------------------------------
   DRAW / HIDE routes from the top-middle UI
   (respects __LINKMODE_SNAP_ON)
   ---------------------------------------- */

async function toggleRouteVisibility(route, isVisible) {
  // Show or hide a single Link Mode route on the map according to checkbox state,
  // obeying the __LINKMODE_SNAP_ON setting for road snapping.
  const name = route.name;
  const color = route.color || ROUTE_COLORS[colorIndex % ROUTE_COLORS.length];

  if (isVisible) {
    // remove existing layer for a clean redraw
    if (routeHighlightLayers[name]) {
      try { map.removeLayer(routeHighlightLayers[name]); } catch {}
      delete routeHighlightLayers[name];
    }

    const layerGroup = L.layerGroup().addTo(map);           // group to hold line and stop markers
    let path = route.coords;                                // base path uses stored coords

    // recompute Euclidean stats so imported routes are correct
    const stats = computeRouteEuclideanStatsForDisplay(route); // get straight-line miles/time
    const straightMiles = stats.milesText || "N/A";
    let roadMilesText = "";

    if (window.__LINKMODE_SNAP_ON) {
      // Ask OSRM for a snapped road path and distance
      const snapped = await buildRoadPathFromCoords(route.coords);
      if (snapped && snapped.path && snapped.path.length >= 2) {
        path = snapped.path;                                // use snapped shape

        if (typeof snapped.meters === "number") {
          const roadMiles = (snapped.meters / 1609.34).toFixed(2); // compute road miles
          // store on the in-memory object
          route.roadMiles = roadMiles;

          // also compute a road-based duration so the UI can show that too
          const avgSpeedMph = 25;
          const minutesRoad = Math.round((parseFloat(roadMiles) / avgSpeedMph) * 60);
          route.roadDuration = minutesRoad < 60
            ? `${minutesRoad} min`
            : `${Math.floor(minutesRoad / 60)} hr ${minutesRoad % 60} min`;

          roadMilesText = " / " + roadMiles + " mi roads";

          // also save these snapped stats back into localStorage
          try {
            const all = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
            const idx = all.findIndex(r => r.name === route.name);
            if (idx !== -1) {
              all[idx].roadMiles = route.roadMiles;
              all[idx].roadDuration = route.roadDuration;
              localStorage.setItem("linkModeRoutes", JSON.stringify(all));
            }
          } catch (e) {
            console.warn("Could not persist road stats for route:", route.name, e);
          }
        }
      }
    }

    const line = L.polyline(path, {
      color,
      weight: 5,
      opacity: 0.9,
      dashArray: window.__LINKMODE_SNAP_ON ? null : "6,4"
    }).addTo(layerGroup);

    // Show start/end markers + direction arrow for this drawn route
    addRouteDirection(path, color, layerGroup);

    // Work out capacity for tooltip
    const totalStudents = (route.totalStudents != null)
      ? route.totalStudents
      : (Array.isArray(route.stops)
        ? route.stops.reduce((sum, s) => {
            const n = parseInt(s.students || 0);
            return sum + (isNaN(n) ? 0 : n);
          }, 0)
        : 0);

    // Prefer road-based duration if it is available, otherwise fall back to Euclidean duration
    const durationToShow = route.roadDuration || stats.durationText;

    const distanceLine = `${straightMiles} mi straight${roadMilesText}` +
      (durationToShow ? ` (~${durationToShow})` : "");

    line.bindTooltip(
      `${route.name}<br>${route.totalStops} stops, ${totalStudents} students<br>${distanceLine}`,
      { direction: "top", permanent: false }
    );

    if (Array.isArray(route.stops)) {
      route.stops.forEach(s => {
        const marker = L.circleMarker([s.lat, s.lon], {
          radius: 6,
          fillColor: color,
          color: "white",
          weight: 2,
          opacity: 1,
          fillOpacity: 0.9
        }).addTo(layerGroup);
        marker.bindTooltip(`Stop #${s.stopNum}<br>${s.road}<br>${s.students} students`);
      });
    }

    routeHighlightLayers[name] = layerGroup;               // store group for later removal
  } else {
    if (routeHighlightLayers[name]) {
      map.removeLayer(routeHighlightLayers[name]);        // remove route from map
      delete routeHighlightLayers[name];                  // clear reference
    }
  }
}

function deleteRoute(name) {
  // Permanently delete a Link Mode route by name and remove any drawn layers.
  if (!confirm(`Delete route "${name}" permanently?`)) return;

  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  const updated = routes.filter(r => r.name !== name);     // filter out this route
  localStorage.setItem("linkModeRoutes", JSON.stringify(updated));

  if (routeHighlightLayers[name]) {
    map.removeLayer(routeHighlightLayers[name]);           // remove from map if drawn
    delete routeHighlightLayers[name];
  }

  if (editingRouteName === name) {
    editingRouteName = null;                               // clear editing flag
    const updateBtn = document.querySelector("#linkmode-route-box button:nth-child(3)");
    if (updateBtn) {
      updateBtn.disabled = true;
      updateBtn.style.opacity = "0.6";
    }
  }

  refreshLinkModeRouteChecklist();                         // refresh UI list after deletion
}


/* ----------------------------------------------------
    EDIT ROUTES WINDOW + INTERACTIVE MAP EDIT BUTTON
   ---------------------------------------------------- */

function startEditingRoute() {
  // Opens a modal window that allows rearranging pickups between routes A and B,
  // and also offers an "Interactive edit" mode on the map.
  // Make sure pickups are loaded
  if (!Array.isArray(pickupRows) || pickupRows.length === 0) {
    alert("Pickup points not loaded yet. Please upload or wait for pickups to finish loading before editing routes.");
    return;
  }

  const allRoutes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  if (!allRoutes.length) {
    alert("No saved routes to edit yet.");
    return;
  }

  // Clean up any old editor
  const oldModal = document.getElementById("route-edit-modal");
  if (oldModal) oldModal.remove();
  const oldOverlay = document.getElementById("route-edit-overlay");
  if (oldOverlay) oldOverlay.remove();

  // ---------- overlay ----------
  const overlay = document.createElement("div");             // dimmed background behind modal
  overlay.id = "route-edit-overlay";
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    background: "rgba(0,0,0,0.45)",
    zIndex: "999998"
  });
  overlay.onclick = () => {
    document.body.removeChild(overlay);                      // close overlay
    document.body.removeChild(modal);                        // close modal
  };

  // ---------- modal ----------
  const modal = document.createElement("div");               // main editing dialog
  modal.id = "route-edit-modal";
  Object.assign(modal.style, {
    position: "fixed",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    background: "white",
    border: "2px solid #444",
    borderRadius: "8px",
    padding: "14px",
    zIndex: "999999",
    boxShadow: "0 6px 24px rgba(0,0,0,0.4)",
    fontFamily: "Arial, sans-serif",
    maxWidth: "560px",
    maxHeight: "520px",
    overflowY: "auto",
    fontSize: "13px"
  });

  const title = document.createElement("h3");                // heading
  title.textContent = "Edit Routes (swap / add / delete)";
  title.style.marginTop = "0";
  title.style.marginBottom = "6px";
  title.style.textAlign = "center";
  modal.appendChild(title);

  const subtitle = document.createElement("div");            // short instructions
  subtitle.innerHTML =
    "<small>Select one or two routes. Click stops to choose <strong>Selection #1</strong> and <strong>Selection #2</strong>, then use the buttons to swap, add (copy), delete, add new points on the map, or open interactive map edit.</small>";
  subtitle.style.marginBottom = "8px";
  modal.appendChild(subtitle);

  // ---------- route selectors (Route A / Route B) ----------
  const selectRow = document.createElement("div");           // row with selectors A and B
  selectRow.style.display = "grid";
  selectRow.style.gridTemplateColumns = "1fr 1fr";
  selectRow.style.gap = "8px";
  selectRow.style.marginBottom = "8px";

  function buildRouteSelect(labelText, id) {
    // Helper to create a labeled select box for picking a route.
    const wrap = document.createElement("div");
    const lab = document.createElement("div");
    lab.textContent = labelText;
    lab.style.fontWeight = "bold";
    lab.style.marginBottom = "2px";
    const sel = document.createElement("select");
    sel.id = id;
    sel.style.width = "100%";
    sel.style.padding = "4px";

    const noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = "-- choose --";
    sel.appendChild(noneOpt);

    allRoutes.forEach(r => {
      const opt = document.createElement("option");
      opt.value = r.name;
      opt.textContent = r.name;
      sel.appendChild(opt);
    });

    wrap.appendChild(lab);
    wrap.appendChild(sel);
    return { wrap, sel };
  }

  const { wrap: wrapA, sel: selectA } = buildRouteSelect("Route A", "edit-route-a");         // first route select
  const { wrap: wrapB, sel: selectB } = buildRouteSelect("Route B (optional)", "edit-route-b"); // optional second

  selectRow.appendChild(wrapA);
  selectRow.appendChild(wrapB);
  modal.appendChild(selectRow);

  // ---------- lists area ----------
  const listContainer = document.createElement("div");       // container that holds stops lists
  listContainer.id = "edit-routes-list-container";
  listContainer.style.borderTop = "1px solid #ddd";
  listContainer.style.paddingTop = "8px";
  listContainer.style.marginTop = "4px";
  listContainer.style.marginBottom = "8px";
  modal.appendChild(listContainer);

  // ---------- buttons ----------
  const buttonRow = document.createElement("div");           // row of actions under lists
  buttonRow.style.display = "flex";
  buttonRow.style.flexWrap = "wrap";
  buttonRow.style.gap = "6px";
  buttonRow.style.margin = "4px 0 6px 0";

  const classicEditBtn  = document.createElement("button"); // open interactive map edit
  const swapBtn   = document.createElement("button");
  const addBtn    = document.createElement("button");
  const deleteBtn = document.createElement("button");
  const saveBtn   = document.createElement("button");
  const cancelBtn = document.createElement("button");

  classicEditBtn.textContent  = "Interactive edit (add/remove)"; // map-based editing
  swapBtn.textContent         = "Swap selected";                 // swap Selection #1 and #2
  addBtn.textContent          = "Add copy (1 → after 2)";        // copy stop from one route to another
  deleteBtn.textContent       = "Delete selected";               // delete selected stops
  saveBtn.textContent         = "Save changes";                  // write back modifications
  cancelBtn.textContent       = "Cancel";                        // close without saving

  [classicEditBtn, swapBtn, addBtn, deleteBtn, saveBtn, cancelBtn].forEach(btn => {
    btn.style.padding = "4px 8px";
    btn.style.fontSize = "12px";
  });

  buttonRow.appendChild(classicEditBtn);
  buttonRow.appendChild(swapBtn);
  buttonRow.appendChild(addBtn);
  buttonRow.appendChild(deleteBtn);
  buttonRow.appendChild(saveBtn);
  buttonRow.appendChild(cancelBtn);

  modal.appendChild(buttonRow);

  const hint = document.createElement("div");                  // small hint under buttons
  hint.innerHTML =
    "<small>Selections: click once for #1 (orange), click a second stop for #2 (blue). Click again to clear.</small>";
  hint.style.color = "#555";
  modal.appendChild(hint);

  document.body.appendChild(overlay);                          // attach overlay to DOM
  document.body.appendChild(modal);                            // attach modal on top

  // ---------- state ----------
  const state = {
    routeAName: "",
    routeBName: "",
    arrA: [],
    arrB: [],
    sel1: null, // { route: 'A' | 'B', index }
    sel2: null
  };

  // helper: recompute live stats for a set of stops
  // this is used both for the header (so one can see how changes affect routes)
  // and when saving, so the stored distance/time match what is shown.
  function computeRouteSummary(stops) {
    if (!Array.isArray(stops) || !stops.length) {
      return {
        totalStudents: 0,
        miles: "0.00",
        durationText: "0 min"
      };
    }

    // keep stop numbers in order
    stops.forEach((s, i) => {
      s.stopNum = i + 1;
    });

    // total students on this route
    const totalStudents = stops.reduce((sum, s) => {
      const n = parseInt(s.students || 0, 10);
      return sum + (isNaN(n) ? 0 : n);
    }, 0);

    // total straight-line distance between stops (treat this as road distance for speed calc)
    let totalMeters = 0;
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1];
      const b = stops[i];

      const lat1 = parseFloat(a.lat || a.latitude || a.Latitude);
      const lon1 = parseFloat(a.lon || a.longitude || a.Longitude);
      const lat2 = parseFloat(b.lat || b.latitude || b.Latitude);
      const lon2 = parseFloat(b.lon || b.longitude || b.Longitude);

      if (isFinite(lat1) && isFinite(lon1) && isFinite(lat2) && isFinite(lon2)) {
        totalMeters += haversineMeters(lat1, lon1, lat2, lon2);
      }
    }

    const milesNumber = totalMeters / 1609.34;
    const miles = milesNumber.toFixed(2);

    // simple road-speed assumption: 25 mph
    const avgSpeedMph = 25;
    const minutes = milesNumber > 0 ? Math.round((milesNumber / avgSpeedMph) * 60) : 0;

    let durationText = "0 min";
    if (minutes > 0) {
      durationText = minutes < 60
        ? `${minutes} min`
        : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
    }

    return { totalStudents, miles, durationText };
  }

  function findRouteByName(name) {
    return allRoutes.find(r => r.name === name);             // helper to locate a route object
  }

  function clearSelections() {
    state.sel1 = null;                                       // clear first selection
    state.sel2 = null;                                       // clear second selection
  }

  function getArrayForRouteKey(routeKey) {
    return routeKey === "A" ? state.arrA : state.arrB;       // choose correct array for route A or B
  }

  // ---------- rendering ----------
  function renderLists() {
    // Redraw both Route A and Route B stop lists based on current state.
    listContainer.innerHTML = "";

    if (!state.routeAName) {
      listContainer.innerHTML = "<em>Select at least Route A to begin editing.</em>";
      updateButtons();
      return;
    }

    listContainer.style.display = "flex";
    listContainer.style.gap = "8px";

    function buildListBox(titleText, stack, routeKey) {
      // Builds a styled list of stops for one route, with select highlighting and stats.
      const box = document.createElement("div");
      box.style.flex = "1";
      box.style.border = "1px solid " + "#ddd";
      box.style.borderRadius = "4px";
      box.style.padding = "4px";
      box.style.fontSize = "12px";
      box.style.maxHeight = "280px";
      box.style.overflowY = "auto";
      box.style.background = routeKey === "A" ? "#f8fafc" : "#faf5ff";

      const head = document.createElement("div");

      // show live stats for this route so the header reflects changes
      const summary = computeRouteSummary(stack);
      head.innerHTML =
        `<strong>${titleText}</strong>` +
        `<br><small>` +
        `${stack.length} stops` +
        ` | ${summary.totalStudents} students` +
        ` | ${summary.miles} mi` +
        ` | ~${summary.durationText}` +
        `</small>`;
      head.style.marginBottom = "4px";
      box.appendChild(head);

      if (!stack.length) {
        const empty = document.createElement("div");
        empty.style.fontStyle = "italic";
        empty.textContent = "(no stops)";
        box.appendChild(empty);
        return box;
      }

      stack.forEach((s, idx) => {
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.justifyContent = "space-between";
        row.style.padding = "2px 3px";
        row.style.cursor = "pointer";

        const isSel1 =
          state.sel1 && state.sel1.route === routeKey && state.sel1.index === idx;
        const isSel2 =
          state.sel2 && state.sel2.route === routeKey && state.sel2.index === idx;

        if (isSel1) {
          row.style.background = "#ffe0b2"; // orange-ish for selection #1
        } else if (isSel2) {
          row.style.background = "#bbdefb"; // blue-ish for selection #2
        } else {
          row.style.background = "transparent";
        }

        const label =
          s.road ||
          s.address ||
          s.PickupPoint ||
          s["Pickup Point"] ||
          `Stop ${idx + 1}`;

        const left = document.createElement("span");
        left.textContent = `${idx + 1}. ${label}`;

        const right = document.createElement("span");
        // "number of students at each pickup point" display
        right.textContent = `${s.students || 0} students`;
        right.style.fontSize = "11px";
        right.style.color = "#555";

        row.appendChild(left);
        row.appendChild(right);

        row.onclick = () => handleRowClick(routeKey, idx); // clicking row sets selection state
        box.appendChild(row);
      });

      return box;
    }

    const titleA = `Route A: ${state.routeAName}`;
    listContainer.appendChild(buildListBox(titleA, state.arrA, "A"));

    if (state.routeBName) {
      const titleB = `Route B: ${state.routeBName}`;
      listContainer.appendChild(buildListBox(titleB, state.arrB, "B"));
    }

    updateButtons();
  }

  function handleRowClick(routeKey, index) {
    // Update selection #1 and #2 when a row is clicked.
    const clickKey = { route: routeKey, index };

    // same as sel1? clear everything if only sel1 is set
    if (state.sel1 &&
        state.sel1.route === clickKey.route &&
        state.sel1.index === clickKey.index &&
        !state.sel2) {
      clearSelections();
    } else if (
      state.sel2 &&
      state.sel2.route === clickKey.route &&
      state.sel2.index === clickKey.index
    ) {
      // clicked sel2 -> clear sel2
      state.sel2 = null;
    } else if (!state.sel1 || (state.sel1 && state.sel2)) {
      // start new selection1 if none or both populated
      state.sel1 = clickKey;
      state.sel2 = null;
    } else {
      // have sel1 only -> set sel2 as second selection
      state.sel2 = clickKey;
    }

    renderLists();
  }

  function syncFromSelects() {
    // Copy selected route names from dropdowns and load their stop arrays.
    state.routeAName = selectA.value || "";
    state.routeBName = selectB.value || "";

    clearSelections();

    const routeA = state.routeAName ? findRouteByName(state.routeAName) : null;
    const routeB = state.routeBName ? findRouteByName(state.routeBName) : null;

    state.arrA = routeA && Array.isArray(routeA.stops) ? routeA.stops.slice() : [];
    state.arrB = routeB && Array.isArray(routeB.stops) ? routeB.stops.slice() : [];

    renderLists();
  }

  function updateButtons() {
    // Enable or disable edit buttons based on current selection and route states.
    const hasSel1 = !!state.sel1;
    const hasSel2 = !!state.sel2;

    swapBtn.disabled = !(hasSel1 && hasSel2);               // swap requires both selections
    addBtn.disabled = !(hasSel1 && hasSel2);                // copy also requires two
    deleteBtn.disabled = !(hasSel1 || hasSel2);             // delete requires at least one selected
    saveBtn.disabled = !state.routeAName;                   // must at least edit route A

    classicEditBtn.disabled  = !state.routeAName && !state.routeBName;

    [classicEditBtn, swapBtn, addBtn, deleteBtn, saveBtn].forEach(btn => {
      btn.style.opacity = btn.disabled ? "0.5" : "1";       // dim disabled buttons
    });
  }

  // ---------- button behaviors ----------

  // 1) Interactive map edit uses existing beginRouteEditing() + updateEditedRoute flow
  classicEditBtn.onclick = () => {
    // Choose which route (A or B) to open on the map in interactive edit mode.
    if (!state.routeAName && !state.routeBName) {
      alert("Select Route A or B first.");
      return;
    }

    let routeKey = "A";
    if (state.routeAName && state.routeBName) {
      const ans = (prompt("Open interactive map edit for which route? (A or B)", "A") || "")
        .trim()
        .toUpperCase();
      if (ans === "B") routeKey = "B";
    } else if (!state.routeAName && state.routeBName) {
      routeKey = "B";
    }

    const targetName = routeKey === "A" ? state.routeAName : state.routeBName;
    const targetRoute = allRoutes.find(r => r.name === targetName);
    if (!targetRoute) {
      alert("Route not found.");
      return;
    }

    // Close the new edit window
    try {
      document.body.removeChild(modal);
      document.body.removeChild(overlay);
    } catch (e) {}

    // Call flow: beginRouteEditing(route)
    // This draws the route on the map, enables marker clicks,
    // and then pressing Update triggers updateEditedRoute().
    beginRouteEditing(targetRoute);
  };

  // 2) Swap / Add / Delete / Save / Cancel (array operations)

  swapBtn.onclick = () => {
    // Swap the stop selected as #1 with the stop selected as #2 between arrays A and/or B.
    if (!(state.sel1 && state.sel2)) return;

    const a = state.sel1;
    const b = state.sel2;

    const arr1 = getArrayForRouteKey(a.route);
    const arr2 = getArrayForRouteKey(b.route);

    if (!arr1 || !arr2) return;
    const tmp = arr1[a.index];          // standard swap
    arr1[a.index] = arr2[b.index];
    arr2[b.index] = tmp;

    renderLists();
  };

  addBtn.onclick = () => {
    // Copy stop from sel1 location to just after sel2 location.
    if (!(state.sel1 && state.sel2)) return;

    const src = state.sel1;
    const dest = state.sel2;

    const srcArr = getArrayForRouteKey(src.route);
    const destArr = getArrayForRouteKey(dest.route);
    if (!srcArr || !destArr) return;

    const srcStop = srcArr[src.index];
    if (!srcStop) return;

    const clone = Object.assign({}, srcStop);           // shallow clone of stop
    destArr.splice(dest.index + 1, 0, clone);          // insert clone after dest index

    clearSelections();
    renderLists();
  };

  deleteBtn.onclick = () => {
    // Delete whichever stops are selected as #1 and #2.
    if (!state.sel1 && !state.sel2) return;

    const delA = [];                                    // indexes to delete from A
    const delB = [];                                    // indexes to delete from B

    if (state.sel1) {
      (state.sel1.route === "A" ? delA : delB).push(state.sel1.index);
    }
    if (state.sel2) {
      (state.sel2.route === "A" ? delA : delB).push(state.sel2.index);
    }

    delA.sort((x, y) => y - x);                         // sort descending to avoid shifting issues
    delB.sort((x, y) => y - x);

    delA.forEach(i => {
      if (i >= 0 && i < state.arrA.length) state.arrA.splice(i, 1);
    });
    delB.forEach(i => {
      if (i >= 0 && i < state.arrB.length) state.arrB.splice(i, 1);
    });

    clearSelections();
    renderLists();
  };

  cancelBtn.onclick = () => {
    // Close editor and dismiss overlay with no save.
    document.body.removeChild(modal);
    document.body.removeChild(overlay);
  };

  saveBtn.onclick = () => {
    // Apply current arrays back into route objects and write to localStorage.
    if (!state.routeAName) {
      alert("Please select Route A before saving.");
      return;
    }

    // use the same summary helper so stored stats match what the header shows
    function applyArrayToRoute(routeName, stopsArray) {
      if (!routeName) return;
      const idx = allRoutes.findIndex(r => r.name === routeName);
      if (idx === -1) return;

      const stops = stopsArray.slice();                // copy stops
      const summary = computeRouteSummary(stops);      // compute students, miles, duration
      const coords = stops.map(s => [s.lat, s.lon]);   // rebuild coords array

      const r = allRoutes[idx];
      r.stops = stops;
      r.coords = coords;
      r.totalStops = stops.length;
      r.totalStudents = summary.totalStudents;
      r.distanceMiles = summary.miles;
      r.duration = summary.durationText;
      r.timestamp = new Date().toLocaleString();
    }

    applyArrayToRoute(state.routeAName, state.arrA);   // apply changes for Route A
    if (state.routeBName) {
      applyArrayToRoute(state.routeBName, state.arrB); // optionally apply for Route B
    }

    localStorage.setItem("linkModeRoutes", JSON.stringify(allRoutes)); // persist all routes

    if (typeof refreshLinkModeRouteChecklist === "function") {
      refreshLinkModeRouteChecklist();                // refresh top-middle checklist display
    }

    alert("Route changes saved.");
    document.body.removeChild(modal);
    document.body.removeChild(overlay);
  };

  // init
  selectA.onchange = selectB.onchange = syncFromSelects; // whenever selects change, reload lists
  syncFromSelects();
}


/* ----------------------------------------------------
    MAP EDIT FLOW
   ---------------------------------------------------- */

function beginRouteEditing(route) {
  // Set up an interactive editing session for a single route on the map
  // using pickup markers as clickable points.
  editingRouteName = route.name;                             // remember name being edited
  selectedPoints = route.stops.map(s => ({
    Latitude: s.lat,
    Longitude: s.lon,
    demand: s.students,
    RoadName: s.road,
    School: s.school,
    District: route.stops[0]?.district || "",
    Notes: s.notes,
    // carry segment info onto the selected point so updates keep it
    "Road Segment Id": s.segmentId || s["Road Segment Id"] || "",
    "Road Segment Name": s.segmentName || s["Road Segment Name"] || s.road || "",
    "Road Segment Start Lat.": s.segmentStartLat ?? s["Road Segment Start Lat."] ?? s.lat,
    "Road Segment Start Long.": s.segmentStartLon ?? s["Road Segment Start Long."] ?? s.lon,
    "Road Segment End Lat.": s.segmentEndLat ?? s["Road Segment End Lat."] ?? s.lat,
    "Road Segment End Long.": s.segmentEndLon ?? s["Road Segment End Long."] ?? s.lon,
    "Road Type": s.roadType || s["Road Type"] || "",
    "Road Segment Length (in miles)": s.segmentLengthMiles ?? s["Road Segment Length (in miles)"] ?? ""
  }));

  alert(`Editing route "${route.name}".\n\nClick pickup points to add or remove them, then click 🆙 Update when finished.`);

  // Enable Update button
  const updateBtn = document.querySelector("#linkmode-route-box button:nth-child(3)");
  if (updateBtn) {
    updateBtn.disabled = false;                              // allow save of edits
    updateBtn.style.opacity = "1.0";
  }

  // Draw the route line
  if (routeLine) { try { map.removeLayer(routeLine); } catch {} } // clear old line if present
  const latlngs = selectedPoints.map(p => [p.Latitude, p.Longitude]);
  if (latlngs.length >= 2) {
    routeLine = L.polyline(latlngs, { color: "blue", weight: 4 }).addTo(map); // main edit line
    map.fitBounds(routeLine.getBounds());

    // Show start/end markers + direction arrow for this editing view
    addRouteDirection(latlngs, "blue");
  } else {
    clearRouteDirectionLayer();                                // no line -> clear direction helpers
  }

  // Highlight selected pickups and toggle clicks
  if (typeof pickupMarkersLayer !== "undefined") {
    pickupMarkersLayer.eachLayer(marker => {
      const lat = marker.getLatLng().lat;
      const lon = marker.getLatLng().lng;
      const isSelected = selectedPoints.some(
        p => Math.abs(p.Latitude - lat) < 0.0001 && Math.abs(p.Longitude - lon) < 0.0001
      );

      if (marker.setStyle) {
        marker.setStyle({
          fillColor: isSelected ? "#00cc00" : "gray",
          color: isSelected ? "white" : "gray"
        });
      }

      marker.off("click");                                     // remove old click handlers
      marker.on("click", () => {
        const existingIndex = selectedPoints.findIndex(
          p => Math.abs(p.Latitude - lat) < 0.0001 && Math.abs(p.Longitude - lon) < 0.0001
        );

        if (existingIndex >= 0) {
          selectedPoints.splice(existingIndex, 1);             // remove stop from route
          if (marker.setStyle) marker.setStyle({ fillColor: "gray", color: "gray" });
        } else {
          const studentsForThisPickup = lookupStudentsFromPickupRows(lat, lon); // new stop students
          selectedPoints.push({
            Latitude: lat,
            Longitude: lon,
            demand: studentsForThisPickup,
            students: studentsForThisPickup,
            RoadName: "",
            School: route.stops[0]?.school || "",
            District: route.stops[0]?.district || ""
          });
          if (marker.setStyle) marker.setStyle({ fillColor: "#00cc00", color: "white" });
        }

        // Redraw the route
        try {
          if (routeLine) map.removeLayer(routeLine);          // remove old line
          const latlngs2 = selectedPoints.map(p => [p.Latitude, p.Longitude]);
          if (latlngs2.length >= 2) {
            routeLine = L.polyline(latlngs2, { color: "blue", weight: 4 }).addTo(map);

            // Update Start/End markers + arrow to follow the new shape
            addRouteDirection(latlngs2, "blue");
          } else {
            // If the route got too short, clear the direction helpers
            clearRouteDirectionLayer();
          }
        } catch (e) {
          console.warn("Failed to redraw route:", e);
        }

        // Update bottom-left stats while editing
        if (typeof updateCurrentRouteStats === "function") {
          updateCurrentRouteStats();
        }
      });
    });
  }

  // Initial stats when editing starts
  if (typeof updateCurrentRouteStats === "function") {
    updateCurrentRouteStats();
  }
}


function updateEditedRoute() {
  // Commit edits from selectedPoints back into the stored route in localStorage["linkModeRoutes"],
  // and export the updated version as a formatted Excel file.
  if (!editingRouteName) return alert("No route selected for editing.");

  // Make sure pickups are loaded before saving
  if (!Array.isArray(pickupRows) || pickupRows.length === 0) {
    alert("Pickup points not loaded yet — please wait until pickups finish loading.");
    return;
  }

  if (!selectedPoints || selectedPoints.length < 2) {
    alert("No pickups selected for the updated route.");
    return;
  }

  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  const idx = routes.findIndex(r => r.name === editingRouteName);
  if (idx === -1) return alert("Cannot find route to update.");

  // --- Build new stop list from selected markers
  const newStops = selectedPoints.map((p, i) => {
    const lat = parseFloat(p.latutude || p.Latitude);         // new latitude from selected point
    const lon = parseFloat(p.longitude || p.Longitude);       // new longitude
    const studentsVal = getStudentsFromSelectedPoint(p);      // recalc students for this point
    const roadName =
      p.RoadName ||
      p["Road Nam"] ||
      p["Road Name"] ||
      p["Pickup Point"] ||
      "";

    // pull any segment fields present on the selected point
    const segId = p["Road Segment Id"] || p.segmentId || "";
    const segName = p["Road Segment Name"] || p.segmentName || roadName;
    const segStartLatRaw = p["Road Segment Start Lat."];
    const segStartLonRaw = p["Road Segment Start Long."];
    const segEndLatRaw   = p["Road Segment End Lat."];
    const segEndLonRaw   = p["Road Segment End Long."];
    const segLenMilesRaw = p["Road Segment Length (in miles)"];
    const segLenMiles = segLenMilesRaw != null ? String(segLenMilesRaw) : "";

    const roadType = p["Road Type"] || p.roadType || "";

    return {
      stopNum: i + 1,
      lat,
      lon,
      students: studentsVal,
      road: roadName,
      school: p.School || p["School Name"] || "",
      // keep segment info here so the export can write it into Route Format
      segmentId: segId || "",
      segmentName: segName || "",
      segmentStartLat: isFinite(parseFloat(segStartLatRaw)) ? parseFloat(segStartLatRaw) : null,
      segmentStartLon: isFinite(parseFloat(segStartLonRaw)) ? parseFloat(segStartLonRaw) : null,
      segmentEndLat:   isFinite(parseFloat(segEndLatRaw)) ? parseFloat(segEndLatRaw) : null,
      segmentEndLon:   isFinite(parseFloat(segEndLonRaw)) ? parseFloat(segEndLonRaw) : null,
      roadType: roadType,
      segmentLengthMiles: segLenMiles
    };
  }).filter(s => !isNaN(s.lat) && !isNaN(s.lon));

  // --- Compute distance (Euclidean), duration, and capacity
  let totalMeters = 0;
  for (let i = 1; i < newStops.length; i++) {
    totalMeters += haversineMeters(
      newStops[i - 1].lat,
      newStops[i - 1].lon,
      newStops[i].lat,
      newStops[i].lon
    );
  }
  const totalMiles = (totalMeters / 1609.34).toFixed(2);                // updated Euclidean miles
  const avgSpeedMph = 25;
  const minutes = Math.round((totalMiles / avgSpeedMph) * 60);
  const durationText =
    minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;

  const totalStudents = newStops.reduce((sum, s) => {
    const n = parseInt(s.students || 0);
    return sum + (isNaN(n) ? 0 : n);
  }, 0);

  // --- Update stored route
  const route = routes[idx];
  route.coords = newStops.map(s => [s.lat, s.lon]);                       // refresh coords
  route.stops = newStops;                                                 // new stops array
  route.totalStops = newStops.length;
  route.totalStudents = totalStudents;
  route.distanceMiles = totalMiles; // Euclidean miles
  route.duration = durationText;
  route.timestamp = new Date().toLocaleString();
  localStorage.setItem("linkModeRoutes", JSON.stringify(routes));        // persist modified routes

  // --- Excel export in "School Bus Routes - Format" layout (single route)
  if (typeof XLSX !== "undefined") {
    const stops = newStops;                                             // alias for convenience

    // per-route "Lakeview / Amish" counts (based on school name text)
    let totalLakeviewPickupPoints = 0;
    let totalLakeviewStudents = 0;
    let totalAmishPickupPoints = 0;
    let totalAmishStudents = 0;

    stops.forEach(s => {
      const studentsNum = Number(s.students || 0) || 0;
      const schoolName = (s.school || "").toLowerCase();
      if (schoolName.indexOf("lakeview") !== -1) {
        totalLakeviewPickupPoints++;
        totalLakeviewStudents += studentsNum;
      } else if (schoolName.indexOf("amish") !== -1) {
        totalAmishPickupPoints++;
        totalAmishStudents += studentsNum;
      }
    });

    const routeDistanceMiles = parseFloat(totalMiles) || 0;
    const routeTravelSeconds = routeDistanceMiles / EXPORT_AVG_SPEED_MPH * 3600; // travel time
    const routeServiceSeconds = stops.reduce((acc, s) => {
      const studentsNum = Number(s.students || 0) || 0;
      return acc + studentsNum * EXPORT_SERVICE_SEC_PER_STUDENT;
    }, 0);
    const routeTotalSeconds = routeTravelSeconds + routeServiceSeconds;

    // depot lat/lon if available
    const depotLat =
      window.depotLat ||
      window.depotLatitude ||
      (window.depotMarker && window.depotMarker.getLatLng().lat) ||
      "";
    const depotLon =
      window.depotLon ||
      window.depotLongitude ||
      (window.depotMarker && window.depotMarker.getLatLng().lng) ||
      "";

    const sheetData = [];

    // Row 1: blank
    sheetData.push([]);

    // Row 2: header labels
    sheetData.push([
      "",
      "Depot Lat",
      "Depot Long",
      "Total Lakeview Pickup Points",
      "Total Lakeview Students",
      "Total Amish Pickup Points",
      "Total Amish students",
      "",
      "",
      "Total Trvel Time",
      "Total Vehicles",
      "Max. Capacity",
      "Max. Distance"
    ]);

    // Row 3: header values (for this single route)
    sheetData.push([
      "",
      depotLat || "",
      depotLon || "",
      totalLakeviewPickupPoints || 0,
      totalLakeviewStudents || 0,
      totalAmishPickupPoints || 0,
      totalAmishStudents || 0,
      "",
      "",
      export_secondsToHMS(routeTravelSeconds),
      1, // one vehicle in this export
      "",
      routeDistanceMiles.toFixed(2)
    ]);

    // Row 4: blank
    sheetData.push([]);

    // Row 5: route summary
    sheetData.push([
      "Route:",
      1,
      "Total Pickup Points:",
      stops.length,
      "Total Students:",
      totalStudents,
      "Service Time/Student:",
      "10.0 seconds"
    ]);

    // Row 6: time summary
    sheetData.push([
      "",
      "Travel Time:",
      export_secondsToHMS(routeTravelSeconds),
      "Service Time:",
      export_secondsToHMS(routeServiceSeconds),
      "Total Travel Time:",
      export_secondsToHMS(routeTotalSeconds)
    ]);

    // Row 7: header row EXACTLY like the template
    sheetData.push([
      "Pickup Point Index",
      "No. of Stuents",
      "Lat",
      "Long ",
      "Pickup Point",
      "School",
      "Travel Time",
      "Service Time",
      "Stopoff Time",
      "",
      "Road Segment Id",
      "Road Segment Name",
      "Road Segment Start Lat.",
      "Road Segment Start Long.",
      "Road Segment End Lat.",
      "Road Segment Start Long.",
      "Road Type",
      "Road Type",
      "Road Segment Length (in miles)"
    ]);

    // Rows 8+: one row per stop
    let cumulativeTravelSeconds = 0;                     // optional cumulative counters
    let cumulativeServiceSeconds = 0;

    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      const prev = i > 0 ? stops[i - 1] : null;

      let legMiles = 0;
      if (prev) {
        legMiles = export_haversineMiles(prev.lat, prev.lon, s.lat, s.lon); // leg distance
      }

      const travelSec = legMiles / EXPORT_AVG_SPEED_MPH * 3600;
      const studentsNum = Number(s.students || 0) || 0;
      const serviceSec = studentsNum * EXPORT_SERVICE_SEC_PER_STUDENT;
      const stopoffSec = travelSec + serviceSec;

      cumulativeTravelSeconds += travelSec;
      cumulativeServiceSeconds += serviceSec;

      const seg = extractSegmentFieldsFromPoint(s);      // segment details for this stop

      sheetData.push([
        i + 1,
        studentsNum || "",
        s.lat != null ? Number(s.lat) : "",
        s.lon != null ? Number(s.lon) : "",
        s.address || s.road || "",
        s.school || "",
        export_secondsToHMS(travelSec),
        export_secondsToHMS(serviceSec),
        export_secondsToHMS(stopoffSec),
        "",
        seg.roadSegmentId || "",
        seg.roadSegmentName || (s.road || ""),
        seg.roadSegmentStartLat || "",
        seg.roadSegmentStartLong || "",
        seg.roadSegmentEndLat || "",
        seg.roadSegmentEndLong || "",
        seg.roadType || "",
        seg.roadType2 || "",
        seg.roadSegmentLengthMiles != null
          ? Number(seg.roadSegmentLengthMiles)
          : ""
      ]);
    }

    const wb = XLSX.utils.book_new();                   // prepare workbook
    const ws = XLSX.utils.aoa_to_sheet(sheetData);      // turns data into sheet
    XLSX.utils.book_append_sheet(wb, ws, "Route");      // route sheet
    XLSX.writeFile(wb, `${editingRouteName} - Updated.xlsx`); // save to file
  }

  // --- Clear visuals and reset
  if (typeof routeHighlightLayers === "object") {
    Object.values(routeHighlightLayers).forEach(layer => {
      try { map.removeLayer(layer); } catch {}
    });
    routeHighlightLayers = {};
  }
  if (typeof routeLine !== "undefined" && routeLine) {
    try { map.removeLayer(routeLine); } catch {}
    routeLine = null;
  }

  // Also clear the Start/End + arrow helpers
  clearRouteDirectionLayer();

  selectedPoints = [];
  if (typeof updateCurrentRouteStats === "function") {
    updateCurrentRouteStats();
  }

  editingRouteName = null;                               // clear edit flag
  const updateBtn = document.querySelector("#linkmode-route-box button:nth-child(3)");
  if (updateBtn) {
    updateBtn.disabled = true;
    updateBtn.style.opacity = "0.6";
  }

  refreshLinkModeRouteChecklist();                       // refresh Link Mode list
  alert(`✅ Route updated and exported in School Bus Route Format (with Segment Id and Name).`);
}


/* =========================================================================
    Export ALL saved linkMode routes in Route Format (multi-sheet workbook)
   ========================================================================= */

function exportAllRoutesAsFormat() {
  // Export every route from localStorage["linkModeRoutes"] into a single Excel workbook,
  // one sheet per route, all following the "School Bus Routes - Format" layout.
  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  if (!routes.length) {
    alert("No saved routes to export.");
    return;
  }
  if (typeof XLSX === "undefined") {
    alert("XLSX library not found. Please include SheetJS on the page first.");
    return;
  }

  // ----- global stats for row 2–3 (across ALL routes) -----
  let totalLakeviewPickupPoints = 0;
  let totalLakeviewStudents = 0;
  let totalAmishPickupPoints = 0;
  let totalAmishStudents = 0;
  let totalTravelSecondsAll = 0;
  let maxRouteDistanceMiles = 0;

  const routeStats = [];                                  // per-route statistics

  routes.forEach(route => {
    const stops = route.stops || [];
    let routeDistanceMiles = 0;
    let routeTravelSeconds = 0;
    let routeServiceSeconds = 0;
    let routeStudents = 0;

    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      const prev = i > 0 ? stops[i - 1] : null;

      if (prev) {
        const legMiles = export_haversineMiles(prev.lat, prev.lon, s.lat, s.lon);
        routeDistanceMiles += legMiles;
        routeTravelSeconds += (legMiles / EXPORT_AVG_SPEED_MPH) * 3600;
      }

      const studentsNum = Number(s.students || 0) || 0;
      routeStudents += studentsNum;
      routeServiceSeconds += studentsNum * EXPORT_SERVICE_SEC_PER_STUDENT;

      const schoolName = (s.school || "").toLowerCase();
      if (schoolName.indexOf("lakeview") !== -1) {
        totalLakeviewPickupPoints++;
        totalLakeviewStudents += studentsNum;
      } else if (schoolName.indexOf("amish") !== -1) {
        totalAmishPickupPoints++;
        totalAmishStudents += studentsNum;
      }
    }

    const routeTotalSeconds = routeTravelSeconds + routeServiceSeconds;
    totalTravelSecondsAll += routeTravelSeconds;
    if (routeDistanceMiles > maxRouteDistanceMiles) {
      maxRouteDistanceMiles = routeDistanceMiles;
    }

    routeStats.push({
      distanceMiles: routeDistanceMiles,
      travelSeconds: routeTravelSeconds,
      serviceSeconds: routeServiceSeconds,
      totalSeconds: routeTotalSeconds,
      totalStudents: routeStudents
    });
  });

  // depot lat/lon if available
  const depotLat =
    window.depotLat ||
    window.depotLatitude ||
    (window.depotMarker && window.depotMarker.getLatLng().lat) ||
    "";
  const depotLon =
    window.depotLon ||
    window.depotLongitude ||
    (window.depotMarker && window.depotMarker.getLatLng().lng) ||
    "";

  const wb = XLSX.utils.book_new();                       // workbook to hold all sheets

  routes.forEach((route, routeIndex) => {
    const stats = routeStats[routeIndex] || {
      distanceMiles: 0,
      travelSeconds: 0,
      serviceSeconds: 0,
      totalSeconds: 0,
      totalStudents: 0
    };
    const stops = route.stops || [];

    const sheetData = [];

    // Row 1: blank
    sheetData.push([]);

    // Row 2: header labels
    sheetData.push([
      "",
      "Depot Lat",
      "Depot Long",
      "Total Lakeview Pickup Points",
      "Total Lakeview Students",
      "Total Amish Pickup Points",
      "Total Amish students",
      "",
      "",
      "Total Trvel Time",
      "Total Vehicles",
      "Max. Capacity",
      "Max. Distance"
    ]);

    // Row 3: header values (global across all routes)
    sheetData.push([
      "",
      depotLat || "",
      depotLon || "",
      totalLakeviewPickupPoints || 0,
      totalLakeviewStudents || 0,
      totalAmishPickupPoints || 0,
      totalAmishStudents || 0,
      "",
      "",
      export_secondsToHMS(totalTravelSecondsAll),
      routes.length,
      "",
      maxRouteDistanceMiles.toFixed(2) || ""
    ]);

    // Row 4: blank
    sheetData.push([]);

    // Row 5: route summary
    const totalStudentsThisRoute =
      stats.totalStudents ||
      stops.reduce((acc, s) => acc + (Number(s.students || 0) || 0), 0);

    sheetData.push([
      "Route:",
      routeIndex + 1,
      "Total Pickup Points:",
      stops.length,
      "Total Students:",
      totalStudentsThisRoute,
      "Service Time/Student:",
      "10.0 seconds"
    ]);

    // Row 6: time summary for this route
    sheetData.push([
      "",
      "Travel Time:",
      export_secondsToHMS(stats.travelSeconds),
      "Service Time:",
      export_secondsToHMS(stats.serviceSeconds),
      "Total Travel Time:",
      export_secondsToHMS(stats.totalSeconds)
    ]);

    // Row 7: header row EXACTLY as template
    sheetData.push([
      "Pickup Point Index",
      "No. of Stuents",
      "Lat",
      "Long ",
      "Pickup Point",
      "School",
      "Travel Time",
      "Service Time",
      "Stopoff Time",
      "",
      "Road Segment Id",
      "Road Segment Name",
      "Road Segment Start Lat.",
      "Road Segment Start Long.",
      "Road Segment End Lat.",
      "Road Segment Start Long.",
      "Road Type",
      "Road Type",
      "Road Segment Length (in miles)"
    ]);

    // Rows 8+: stops
    let cumulativeTravelSeconds = 0;
    let cumulativeServiceSeconds = 0;

    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      const prev = i > 0 ? stops[i - 1] : null;

      let legMiles = 0;
      if (prev) {
        legMiles = export_haversineMiles(prev.lat, prev.lon, s.lat, s.lon);
      }

      const travelSec = legMiles / EXPORT_AVG_SPEED_MPH * 3600;
      const studentsNum = Number(s.students || 0) || 0;
      const serviceSec = studentsNum * EXPORT_SERVICE_SEC_PER_STUDENT;
      const stopoffSec = travelSec + serviceSec;

      cumulativeTravelSeconds += travelSec;
      cumulativeServiceSeconds += serviceSec;

      const seg = extractSegmentFieldsFromPoint(s);

      sheetData.push([
        i + 1,
        studentsNum || "",
        s.lat != null ? Number(s.lat) : "",
        s.lon != null ? Number(s.lon) : "",
        s.address || s.road || "",
        s.school || "",
        export_secondsToHMS(travelSec),
        export_secondsToHMS(serviceSec),
        export_secondsToHMS(stopoffSec),
        "",
        seg.roadSegmentId || "",
        seg.roadSegmentName || (s.road || ""),
        seg.roadSegmentStartLat || "",
        seg.roadSegmentStartLong || "",
        seg.roadSegmentEndLat || "",
        seg.roadSegmentEndLong || "",
        seg.roadType || "",
        seg.roadType2 || "",
        seg.roadSegmentLengthMiles != null
          ? Number(seg.roadSegmentLengthMiles)
          : ""
      ]);
    }

    let sheetName = route.name || `Route ${routeIndex + 1}`;        // name the sheet after route
    if (sheetName.length > 31) sheetName = sheetName.slice(0, 31); // Excel sheet name length limit
    const ws = XLSX.utils.aoa_to_sheet(sheetData);                  // convert data into a worksheet
    XLSX.utils.book_append_sheet(wb, ws, sheetName);                // add sheet to workbook
  });

  XLSX.writeFile(wb, "all_routes_format.xlsx");                    // save combined workbook
  alert("Exported all saved routes in School Bus Route Format (one sheet per route).");
}


/* =========================================================================
    “Format XLSX” Importer (for linkModeRoutes)
   ========================================================================= */


window.ROUTE_COLORS = window.ROUTE_COLORS || ["blue", "green", "red", "purple", "orange", "yellow", "brown", "teal"]; // ensure global palette exists
window.__FORMAT_BTN_ADDED = window.__FORMAT_BTN_ADDED || false; // add once

// helper: Haversine distance in meters (used for summary miles)
function __fmt_haversineMeters(lat1, lon1, lat2, lon2) {
  // A local Haversine helper specifically for formatted import calculations.
  const R = 6371000;
  const toRad = x => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat/2)*Math.sin(dLat/2) +
            Math.cos(toRad(lat1))*Math.cos(toRad(lat2)) *
            Math.sin(dLon/2)*Math.sin(dLon/2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// read a File into an ArrayBuffer (what SheetJS expects)
function __fmt_readFileAsArrayBuffer(file) {
  // Wraps FileReader into a Promise that resolves with an ArrayBuffer.
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);  // pass through array buffer
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

// open a file chooser and kick off the import
function openFormattedRoutesFileDialog() {
  // Entry point for importing Excel routes in the "School Bus Routes - Format".
  if (typeof XLSX === "undefined") {
    alert("XLSX library not found. Please include SheetJS on the page first.");
    return;
  }
  const input = document.createElement("input");       // hidden file picker
  input.type = "file";
  input.accept = ".xlsx,.xls";
  input.onchange = async function () {
    const chosen = input.files && input.files[0];
    if (!chosen) return;
    try {
      const buf = await __fmt_readFileAsArrayBuffer(chosen); // get ArrayBuffer
      await importFormattedRoutesMulti(buf, chosen.name);    // parse and import
    } catch (err) {
      console.error("[Format Import] Failed:", err);
      alert("Sorry, I couldn't read that Excel file.");
    }
  };
  input.click();
}

// the main importer: scan sheets, find “Pickup Point Index” blocks, build routes
async function importFormattedRoutesMulti(arrayBuffer, fileName) {
  // Walks through every sheet and every "Pickup Point Index" block,
  // reconstructing each route region into linkModeRoutes entries.
  const wb = XLSX.read(arrayBuffer, { type: "array" });
  const norm = s => String(s || "").trim().toLowerCase(); // normalization helper for header names

  const importedRoutes = [];                               // will hold reconstructed routes

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null }); // 2D array of rows
    if (!Array.isArray(rows) || rows.length === 0) continue;

    // find rows where the first cell is exactly "Pickup Point Index"
    const headerIndexes = [];
    for (let r = 0; r < rows.length; r++) {
      const firstCellRaw = (rows[r] && rows[r][0]) ? String(rows[r][0]).trim() : "";
      if (firstCellRaw.toLowerCase() === "pickup point index") headerIndexes.push(r);
    }
    if (headerIndexes.length === 0) continue;

    // parse each block between header rows
    for (let h = 0; h < headerIndexes.length; h++) {
      const headerRowIndex = headerIndexes[h];
      const nextHeaderRowIndex = (h + 1 < headerIndexes.length) ? headerIndexes[h + 1] : rows.length;

      // try to read a name like:
      //   Route: <Name>       (within ~10 rows above the header)
      let routeName = "";
      for (let up = Math.max(0, headerRowIndex - 10); up < headerRowIndex; up++) {
        const row = rows[up] || [];
        const theCell0 = (row[0] == null) ? "" : String(row[0]);
        const c0 = theCell0.trim().toLowerCase();
        if (c0 === "route:") {
          const val = (row[1] != null) ? String(row[1]).trim() : "";
          if (val) routeName = "Route " + val;
        }
      }
      if (!routeName) {
        routeName = (fileName || "Imported").replace(/\.[^.]+$/, "") + " - Route " + (importedRoutes.length + 1);
      }

      // decode header row to find important columns in this block
      const headerCells = rows[headerRowIndex] || [];
      let latCol = -1, lonCol = -1, studentsCol = -1, pickupTextCol = -1, schoolCol = -1;
      // look for segment-related columns too
      let segIdCol = -1, segNameCol = -1;
      let segStartLatCol = -1, segStartLonCol = -1;
      let segEndLatCol = -1, segEndLonCol = -1;
      let roadTypeCol = -1, segLenMilesCol = -1;

      for (let c = 0; c < headerCells.length; c++) {
        const htxt = norm(headerCells[c]);
        if (htxt === "lat") latCol = c;
        if (htxt === "long" || htxt === "lon" || htxt === "long ") lonCol = c;
        if (htxt === "no. of stuents" || htxt === "no. of students" || htxt === "students") studentsCol = c;
        if (htxt === "pickup point") pickupTextCol = c;
        if (htxt === "school") schoolCol = c;

        if (htxt === "road segment id") segIdCol = c;
        if (htxt === "road segment name") segNameCol = c;
        if (htxt === "road segment start lat.") segStartLatCol = c;
        if (htxt === "road segment start long.") segStartLonCol = c;
        if (htxt === "road segment end lat.") segEndLatCol = c;
        if (htxt === "road segment end long.") segEndLonCol = c;
        if (htxt === "road type") roadTypeCol = c;
        if (htxt === "road segment length (in miles)") segLenMilesCol = c;
      }
      if (latCol === -1 || lonCol === -1) {
        console.warn(`[Format Import] Skipping a block in "${sheetName}" (Lat/Lon columns missing).`);
        continue;
      }

      // read rows until next header, building stops
      const stops = [];
      for (let r = headerRowIndex + 1; r < nextHeaderRowIndex; r++) {
        const row = rows[r] || [];
        const lat = parseFloat(row[latCol]);
        const lon = parseFloat(row[lonCol]);
        if (!isFinite(lat) || !isFinite(lon)) continue;   // skip rows without coords

        const studentsVal = (studentsCol !== -1) ? parseInt(row[studentsCol] || 0, 10) : 0;
        const pickupTxt = (pickupTextCol !== -1) ? String(row[pickupTextCol] || "").trim() : "";
        const schoolTxt  = (schoolCol !== -1) ? String(row[schoolCol] || "").trim() : "";

        // pull segment fields from the file if present
        const segIdVal = segIdCol !== -1 ? row[segIdCol] : "";
        const segNameVal = segNameCol !== -1 ? row[segNameCol] : "";
        const segStartLatVal = segStartLatCol !== -1 ? parseFloat(row[segStartLatCol]) : null;
        const segStartLonVal = segStartLonCol !== -1 ? parseFloat(row[segStartLonCol]) : null;
        const segEndLatVal   = segEndLatCol   !== -1 ? parseFloat(row[segEndLatCol])   : null;
        const segEndLonVal   = segEndLonCol   !== -1 ? parseFloat(row[segEndLonCol])   : null;
        const roadTypeVal    = roadTypeCol    !== -1 ? row[roadTypeCol] : "";
        const segLenMilesVal = segLenMilesCol !== -1 ? row[segLenMilesCol] : "";

        stops.push({
          stopNum: stops.length + 1,
          lat, lon,
          students: isNaN(studentsVal) ? 0 : studentsVal,
          road: pickupTxt || "Unknown",
          address: pickupTxt || "",
          school: schoolTxt,
          district: "",
          notes: "",
          // store segment info directly on the stop, so export can use it later
          segmentId: segIdVal || "",
          segmentName: segNameVal || (pickupTxt || "Unknown"),
          segmentStartLat: isFinite(segStartLatVal) ? segStartLatVal : null,
          segmentStartLon: isFinite(segStartLonVal) ? segStartLonVal : null,
          segmentEndLat: isFinite(segEndLatVal) ? segEndLatVal : null,
          segmentEndLon: isFinite(segEndLonVal) ? segEndLonVal : null,
          roadType: roadTypeVal || "",
          segmentLengthMiles: segLenMilesVal || ""
        });
      }

      if (stops.length >= 2) {
        // compute miles + simple duration estimate (25 mph)
        let totalMeters = 0;
        for (let i = 1; i < stops.length; i++) {
          totalMeters += __fmt_haversineMeters(stops[i-1].lat, stops[i-1].lon, stops[i].lat, stops[i].lon);
        }
        const miles = (totalMeters / 1609.34).toFixed(2);
        const minutes = Math.round((parseFloat(miles) / 25) * 60);
        const durationText = minutes < 60 ? (minutes + " min") : (Math.floor(minutes/60) + " hr " + (minutes % 60) + " min");

        const totalStudents = stops.reduce((sum, s) => {
          const n = parseInt(s.students || 0);
          return sum + (isNaN(n) ? 0 : n);
        }, 0);

        importedRoutes.push({
          name: routeName,
          coords: stops.map(s => [s.lat, s.lon]),
          stops,
          totalStops: stops.length,
          totalStudents,
          distanceMiles: miles,
          duration: durationText
        });
      }
    }
  }

  if (importedRoutes.length === 0) {
    alert("I couldn't find any route blocks (looked for 'Pickup Point Index' headers).");
    return;
  }

  // merge imports into existing linkModeRoutes (replace by name)
  const existing = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  let colorIndexLocal = 0;

  importedRoutes.forEach((r) => {
    const idx = existing.findIndex(x => x.name === r.name); // replace by route name
    if (idx !== -1) existing.splice(idx, 1);

    const color = window.ROUTE_COLORS[colorIndexLocal % window.ROUTE_COLORS.length];
    colorIndexLocal++;

    existing.push({
      name: r.name,
      color,
      coords: r.coords,
      stops: r.stops, // stops already contain segment info
      totalStops: r.totalStops,
      totalStudents: r.totalStudents,
      distanceMiles: r.distanceMiles,
      duration: r.duration,
      timestamp: new Date().toLocaleString()
    });
  });
  localStorage.setItem("linkModeRoutes", JSON.stringify(existing));

  // Refresh checklist so routes can be chosen for display
  if (typeof window.refreshLinkModeRouteChecklist === "function") {
    window.refreshLinkModeRouteChecklist();
  }

  const names = importedRoutes.map(r => `${r.name} (${r.totalStops} stops, ${r.totalStudents} students)`).join("\n• ");
  alert(`Imported ${importedRoutes.length} routes:\n\n• ${names}\n\nUse the Saved Routes checklist (top middle) to display routes when needed.`);
}

// Helper: get currently checked routes in the top-middle list
function __getCheckedLinkmodeRoutes() {
  // Read checkboxes in the Link Mode saved routes list and return the corresponding route objects.
  const routes = JSON.parse(localStorage.getItem("linkModeRoutes") || "[]");
  const listDiv = document.getElementById("linkmode-route-list");
  if (!listDiv) return [];
  const checks = Array.from(listDiv.querySelectorAll('input[type="checkbox"][data-name]')).filter(c => c.checked);
  const names = checks.map(c => c.dataset.name);
  return routes.filter(r => names.includes(r.name));
}

// Helper: redraw checked routes to match current snap mode
async function __redrawCheckedLinkmodeRoutesWithCurrentSnapMode() {
  // Clear and redraw only those Link Mode routes whose checkboxes are currently checked,
  // respecting the __LINKMODE_SNAP_ON flag for straight vs road snapping.
  const checkedRoutes = __getCheckedLinkmodeRoutes();
  const checkedNames = checkedRoutes.map(r => r.name);

  // remove existing layers for these routes
  checkedRoutes.forEach(r => {
    const name = r.name;
    if (routeHighlightLayers[name]) {
      try { map.removeLayer(routeHighlightLayers[name]); } catch {}
      delete routeHighlightLayers[name];
    }
  });

  // draw again with snap setting
  for (const r of checkedRoutes) {
    await toggleRouteVisibility(r, true);
  }

  // After snapping mode changes, refresh the checklist labels,
  // but keep the same boxes checked as before.
  if (typeof refreshLinkModeRouteChecklist === "function") {
    refreshLinkModeRouteChecklist();
    const listDiv = document.getElementById("linkmode-route-list");
    if (listDiv && checkedNames.length) {
      const checks = listDiv.querySelectorAll('input[type="checkbox"][data-name]');
      checks.forEach(chk => {
        if (checkedNames.indexOf(chk.dataset.name) !== -1) {
          chk.checked = true;                               // restore check state
        }
      });
    }
  }
}


const __redrawCheckedRoutesWithCurrentSnapMode = __redrawCheckedLinkmodeRoutesWithCurrentSnapMode;


/* -----------------------------------------
   Attach legacy auto-add upload button
   ----------------------------------------- */
(function __fmt_attachButtonWhenReady() {
  // This IIFE marks that the format-import button logic has run at least once.
  // The actual Upload button is added earlier in createLinkModeRouteBox.
  window.__FORMAT_BTN_ADDED = true;
})();

// Small timer to keep the bottom-left "current capacity" box
// in sync while routes are built in Link Mode.
setInterval(function () {
  if (typeof updateCurrentRouteStats === "function") {
    updateCurrentRouteStats();
  }
}, 1000);


// References: ChatGPT, https://leafletjs.com/reference.html,
// https://www.liedman.net/leaflet-routing-machine/,
// https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy
// https://www.openstreetmap.org
// https://project-osrm.org/, https://developer.mozilla.org/en-US/docs/Web/API/Document/createElement,
// https://developer.mozilla.org/en-US/docs/Web/API/Web_Storage_API
// https://github.com/bbecquet/Leaflet.PolylineDecorator
