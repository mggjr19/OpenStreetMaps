// schools.js – load schools via file picker + red markers + tooltips + route start/end from schools.

// Main helper to query OSM/Nominatim + Overpass for Lakeview schools
// and return a list of unique school names that contain the word "Lakeview".
async function extractLakeviewSchools() {
  // Build Nominatim URL using the Lakeview district address as the search query
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q="
    + encodeURIComponent("2482 Mercer Street, Sandy Lake Township, PA 16153, United States");

  // Request a geocoded location for the address
  const nomResponse = await fetch(url);

  // Parse JSON from Nominatim
  const results = await nomResponse.json();

  // If nothing comes back, bail out with an empty list
  if (!results || !results.length) {
    console.log("address not found");
    return [];
  }

  // Extract latitude/longitude from the first result and coerce to numbers
  const lat = +results[0].lat;
  const lon = +results[0].lon;

  // Build an Overpass query to find school amenities in a 40km radius
  const overpassQuery =
    `[out:json][timeout:25];
     (
       node["amenity"="school"](around:40000,${lat},${lon});
       way["amenity"="school"](around:40000,${lat},${lon});
       relation["amenity"="school"](around:40000,${lat},${lon});
     );
     out center;`;

  // Send the Overpass query to the Overpass API
  const overpassResponse = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    body: overpassQuery
  });

  // Parse JSON for the list of school elements
  const schoolData = await overpassResponse.json();

  // Final list of school names to return
  const schoolNames = [];

  // Map used to avoid duplicates based on lowercased name
  const nameSeen = {};

  // Normalize elements list in case elements is missing or not an array
  const elementsList = Array.isArray(schoolData.elements) ? schoolData.elements : [];

  // Walk through each Overpass element and collect unique "Lakeview" schools
  for (let i = 0; i < elementsList.length; i++) {
    const e = elementsList[i];

    // Safely pull the name from tags and trim whitespace
    const schoolName = (e.tags && e.tags.name) ? String(e.tags.name).trim() : "";

    // Lowercased version for duplicate detection
    const nameKey = schoolName.toLowerCase();

    // Add only Lakeview schools that have not been seen before
    if (schoolName && nameKey.indexOf("lakeview") !== -1 && !nameSeen[nameKey]) {
      nameSeen[nameKey] = true;
      schoolNames.push(schoolName);
    }
  }

  // Log out the discovered school names for debugging
  console.log("Lakeview School District Schools:", schoolNames);

  // Return the final list to the caller
  return schoolNames;
}
// NOTE: we do NOT call extractLakeviewSchools() automatically anymore.

// --- School type icons ---
// Path corresponds to your static /icons folder.

// Icon used for Amish schools
const amishIcon = new L.Icon({
  iconUrl: '/icons/AmishSchool.png',
  iconSize: [32, 32],
  iconAnchor: [16, 32],
  popupAnchor: [0, -28]
});

// Icon used for regular public schools
const regularIcon = new L.Icon({
  iconUrl: '/icons/RegularSchool.png',
  iconSize: [32, 32],
  iconAnchor: [16, 32],
  popupAnchor: [0, -28]
});

// Icon used for private schools
const privateIcon = new L.Icon({
  iconUrl: '/icons/PrivateSchool.png',
  iconSize: [32, 32],
  iconAnchor: [16, 32],
  popupAnchor: [0, -28]
});

// holds all school markers so we can clear them or look them up
const schoolMarkers = [];

/* ===========================================
   Helpers to manage school markers on the map
   =========================================== */

// remove all existing school markers from the map
function clearAllSchoolMarkers() {
  // Remove each marker layer from the Leaflet map instance
  schoolMarkers.forEach(marker => {
    try {
      map.removeLayer(marker);
    } catch (e) {
      // ignore errors removing layers
    }
  });

  // Reset the array so it is empty but reuses the same reference
  schoolMarkers.length = 0; // reset array
}

/* ======================================================
   Shared click handler for school markers
   (start / finish routes exactly like before)
   ====================================================== */

// Attach a shared click handler to a given school marker that
// starts or completes a route depending on the current selection state.
function attachSchoolClickHandler(marker) {
  // remove any previous click handler so we don't double-bind
  marker.off("click");

  // Attach a fresh click listener for route building
  marker.on("click", function () {
    // Route building only works when Link Mode is on
    if (!linkMode) {
      alert("Enable 'Link Mode' first!");
      return;
    }

    // this is your existing check before building routes
    checkSettings();

    // Grab school info 
    const schoolName = marker.schoolName || "School";
    const schoolLat  = marker.getLatLng().lat;
    const schoolLon  = marker.getLatLng().lng;

    // if the route started at a PICKUP first item has no .schoolName,
    // then clicking a school means "finish here".
    if (selectedPoints.length > 0 && !selectedPoints[0].schoolName) {
      // add the school as the final point
      selectedPoints.push({
        schoolName: schoolName,
        Latitude:   schoolLat,
        Longitude:  schoolLon,
        latutude:   schoolLat,
        longitude:  schoolLon,
        demand: 0
      });

      // draw the line from pickup(s) -> ... -> school
      let latlngs = selectedPoints.map(p => {
        const plat = parseFloat(p.latutude || p.Latitude);
        const plon = parseFloat(p.longitude || p.Longitude);
        return (!isNaN(plat) && !isNaN(plon)) ? [plat, plon] : null;
      }).filter(Boolean);

      // Remove any existing route polyline before drawing the new one
      if (routeLine) map.removeLayer(routeLine);

      // Draw a fresh polyline using the updated route points
      routeLine = L.polyline(latlngs, { color: 'blue', weight: 4 }).addTo(map);

      // Adjust the map view to fit the completed route
      map.fitBounds(routeLine.getBounds());

      // Confirm to the user that the route ends at this school
      alert(`Route completed! Ends at ${schoolName}.\n\nNow you can save this route.`);
      return; // important: don't fall through to the "start at school" logic
    }

    // If no route started or user explicitly wants school-first
    // START ROUTE at the school 
    if (selectedPoints.length === 0 || !selectedPoints[0].schoolName) {
      // START ROUTE
      selectedPoints = [];

      // Remove any old route line if present
      if (routeLine) {
        map.removeLayer(routeLine);
        routeLine = null;
      }

      // Add the school as the very first route point
      selectedPoints.push({
        schoolName: schoolName,
        Latitude:   schoolLat,
        Longitude:  schoolLon,
        latutude:   schoolLat,
        longitude:  schoolLon,
        demand: 0
      });

      // Log the starting point for debugging purposes
      console.log("School clicked:", selectedPoints[0]);

      // Display instructions that the route has started at this school
      alert(`Route started at ${schoolName}!\n\nNow click pickup points, then click this school again to complete the route.`);

      // Reset the student counter box because the route is empty on students
      const box = document.querySelector(".student-counter");
      if (box) box.innerHTML = "<strong>Students on Bus:</strong> 0";
    } else {
      // COMPLETE school-first loop

      // Capture values into separate variables for clarity
      const schoolName2 = schoolName;
      const schoolLat2  = schoolLat;
      const schoolLon2  = schoolLon;

      // Add school as final point and redraw
      selectedPoints.push({
        schoolName: schoolName2,
        Latitude:   schoolLat2,
        Longitude:  schoolLon2,
        latutude:   schoolLat2,
        longitude:  schoolLon2,
        demand: 0
      });

      // Try to find the route's starting school marker to use its coordinates if needed
      let routeSchool = schoolMarkers.find(m => m.schoolName === selectedPoints[0].schoolName);
      if (!routeSchool) routeSchool = { schoolLat: schoolLat2, schoolLon: schoolLon2 };

      // Build a clean lat/lon path from the selected points
      let latlngs = selectedPoints.map(p => {
        const plat = parseFloat(p.latutude || p.Latitude);
        const plon = parseFloat(p.longitude || p.Longitude);
        return (!isNaN(plat) && !isNaN(plon)) ? [plat, plon] : null;
      }).filter(Boolean);

      // Remove old route line if present
      if (routeLine) map.removeLayer(routeLine);

      // Draw the completed return-to-school loop
      routeLine = L.polyline(latlngs, { color: 'blue', weight: 4 }).addTo(map);

      // Let the user know the loop route has been completed
      alert(`Route completed! Returns to ${schoolName2}.\n\nNow you can save this route.`);
    }
  });
}

/* ===========================================
   Build markers from uploaded school rows
   =========================================== */

// This function is called after uploading a schools file.
// It creates markers from the rows and keeps them in schoolMarkers.
function handleSchoolRowsAfterUpload(schoolRows) {
  // Guard against invalid or empty file input
  if (!Array.isArray(schoolRows) || schoolRows.length === 0) {
    alert("No school rows found in that file.");
    return;
  }

  // clear any previous schools before drawing new ones
  clearAllSchoolMarkers();

  // Walk through each row and build a Leaflet marker if coordinates are valid
  schoolRows.forEach(row => {
    // try to read latitude / longitude from typical column names
    const lat = parseFloat(row.Latitude || row.latitude || row.lat);
    const lon = parseFloat(row.Longitude || row.longitude || row.lon);

    // Skip any row that does not contain valid coordinates
    if (isNaN(lat) || isNaN(lon)) {
      console.log("Skipped invalid coordinates for:", row);
      return;
    }

    // Figure out school type from either "Type" or "School Type" columns
    let typeText =
      (row.Type != null ? row.Type : row["School Type"]) || "";

    // Normalize type text to lower-case so matching is easier
    let type = String(typeText).trim().toLowerCase();

    // default icon is "regular"
    let iconToUse = regularIcon;
    if (type === "amish") {
      iconToUse = amishIcon;
    } else if (type === "private") {
      iconToUse = privateIcon;
    } else if (type === "regular") {
      iconToUse = regularIcon;
    }

    // build popup text using the same fields as your old code
    const popupText =
      "<strong>" + (row.Name || "Unnamed School") + "</strong><br>" +
      (row["Address 1"] || "") + "<br>" +
      (row.City || "") + ", " + (row.State || "") + " " + (row.Zip || "");

    // Create a Leaflet marker and attach popup + tooltip
    const marker = L.marker([lat, lon], { icon: iconToUse })
      .addTo(map)
      .bindPopup(popupText)
      .bindTooltip(
        `${row.Name || "School"} (${type || "regular"})`,
        { permanent: false, direction: "top", offset: [0, -10] }
      );

    // save useful info on the marker so the route-start logic can use it
    marker.schoolName = row.Name || "School";
    marker.schoolLat = lat;
    marker.schoolLon = lon;

    // *** NEW: attach the same route-building behavior immediately ***
    attachSchoolClickHandler(marker);

    // Track this marker so it can be cleared or reused later
    schoolMarkers.push(marker);
  });

  // Log that all markers from the file are on the map
  console.log("All school markers have been added to the map from uploaded file.");
}

/* ======================================================
   File picker button (added into district search box)
   ====================================================== */

// open a file chooser so user can pick a schools file (.xlsx/.xls/.csv)
function openSchoolsFileDialog() {
  // Make sure SheetJS is available before proceeding
  if (typeof XLSX === "undefined") {
    alert("Error: XLSX library not found. Please include SheetJS on the page.");
    return;
  }

  // Create an invisible <input type="file"> element
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".xlsx,.xls,.csv";

  // When the user picks a file, begin reading and parsing it
  input.onchange = function () {
    const file = input.files && input.files[0];
    if (!file) return;

    // Pull file name and extension for later use
    const fileName = file.name || "";
    const lowerName = fileName.toLowerCase();
    const dotIndex = lowerName.lastIndexOf(".");
    const ext = dotIndex >= 0 ? lowerName.substring(dotIndex + 1) : "";

    // FileReader will load the file content
    const reader = new FileReader();

    // Common handler for once the file is loaded into memory
    reader.onload = function (e) {
      try {
        const data = e.target.result;
        let workbook;

        // if it's CSV, treat the data as text; otherwise as array buffer
        if (ext === "csv") {
          const text = typeof data === "string"
            ? data
            : new TextDecoder("utf-8").decode(data);
          workbook = XLSX.read(text, { type: "string" });
        } else {
          workbook = XLSX.read(data, { type: "array" });
        }

        // Use the first sheet as the source of school data
        const firstSheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[firstSheetName];

        // Convert sheet rows into an array of objects
        const schoolData = XLSX.utils.sheet_to_json(sheet);

        // Guard for empty or malformed school data
        if (!schoolData || schoolData.length === 0) {
          alert("Error: The schools file is empty or formatted incorrectly.");
          return;
        }

        // Build markers from the parsed rows
        handleSchoolRowsAfterUpload(schoolData);

        // Notify that the data load and marker creation is complete
        alert(
          'Loaded ' + schoolData.length + ' school row(s) from "' + fileName +
          '".\nYou can now click schools on the map to start/finish routes.'
        );
      } catch (error) {
        // Log the actual error and show a friendly alert
        console.error("Error while processing the schools file:", error);
        alert("Error: The schools file could not be processed. Please check the format and try again.");
      }
    };

    // choose read mode based on extension
    if (ext === "csv") {
      reader.readAsText(file);
    } else {
      reader.readAsArrayBuffer(file);
    }
  };

  // Trigger the file picker dialog
  input.click();
}

// Attach the "Schools file" button to the district search box after page load.
window.addEventListener("load", function () {
  // Locate the district control container where the new button will live
  const districtBox = document.getElementById("districtControlBox");
  if (!districtBox) {
    console.log("districtControlBox not found – cannot attach schools upload button.");
    return;
  }

  // simple row under the district inputs
  const row = document.createElement("div");
  row.style.marginTop = "6px";

  // Label describing what the button does
  const label = document.createElement("span");
  label.textContent = "Schools file: ";

  // Button that opens the file picker for school data
  const btn = document.createElement("button");
  btn.textContent = "Choose file";
  btn.style.marginLeft = "4px";
  btn.style.padding = "3px 8px";
  btn.style.fontSize = "12px";
  btn.onclick = openSchoolsFileDialog;

  // Assemble the row and attach it into the district box
  row.appendChild(label);
  row.appendChild(btn);
  districtBox.appendChild(row);
});

/* ======================================================
   Legacy setTimeout block – now reuses attachSchoolClickHandler
   ====================================================== */

// This keeps  original behavior for any school markers that might
// already be on the map shortly after load (if you ever add them elsewhere).
setTimeout(() => {
  // Inspect all layers on the map to discover any school markers
  map.eachLayer(function (layer) {
    if (layer instanceof L.Marker &&
      (layer.options.icon === amishIcon ||
       layer.options.icon === regularIcon ||
       layer.options.icon === privateIcon)) {

      // make sure these markers also get the route-building click logic
      attachSchoolClickHandler(layer);

      // also register them in schoolMarkers list if not already present
      if (!schoolMarkers.includes(layer)) {
        schoolMarkers.push(layer);
      }
    }
  });
}, 2000);

// References: ChatGPT, https://nominatim.org/release-docs/develop/api/Search/,
// https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL, https://overpass-turbo.eu/,
// https://leafletjs.com/reference.html#marker, https://leafletjs.com/reference.html#tooltip,
// https://github.com/pointhi/leaflet-color-markers, https://docs.sheetjs.com/,
// https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API,
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/try...catch,
// https://wiki.openstreetmap.org/wiki/Tag:amenity%3Dschool
