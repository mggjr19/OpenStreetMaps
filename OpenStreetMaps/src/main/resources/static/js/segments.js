// segments.js – buffer polygon, query Overpass, build segment records, draw polylines, legend, filter, export. 

// keeps one copy of each unique road segment found near the district
var districtRoadSegments = {};          // object keyed by a stable segment key, value is a record with fields about that segment

// unique integer ID counter for district segments
var districtSegmentCounter = 0;         // monotonically increasing ID so every segment gets a simple integer identifier

// layer that shows colored district segments on the map
var currentDistrictSegLayer = null;     // Leaflet layer group that holds all currently drawn segment polylines

// legend box for surface colors
var surfaceLegendControl = null;        // Leaflet control that renders the surface-type legend in the corner of the map

// shows the rectangle used to pull road segments 
var currentRangeBox = null;            // Leaflet rectangle that visually shows the Overpass query bounding box

// remembers whichever line was clicked last 
var lastClickedSegmentLine = null;     // reference to the last clicked polyline so its highlight style can be reset

// keeps a clean copy so the filter can turn types on/off and restore everything
var originalDistrictRoadSegments = null;  // deep copy of all segments, used when the surface filter is toggled

// builds a small block for the popup using the saved segment fields
function buildSegmentPopupHtml(segmentRecord) {
  // initialize a link to OSM for this way, default is empty
  var wayLink = "";
  // when WayID starts with "way/" build a clickable link to openstreetmap.org
  if (segmentRecord && segmentRecord.WayID && String(segmentRecord.WayID).indexOf("way/") === 0) {
    var wayNum = String(segmentRecord.WayID).slice(4);  // remove "way/" prefix to get the numeric part
    wayLink = ' <a href="https://www.openstreetmap.org/way/' + wayNum + '" target="_blank" rel="noopener">OSM</a>';
  }

  // pull fields out into simple variables
  var idText       = segmentRecord.SegmentId   || "";   // ID label shown in popup
  var nameText     = segmentRecord.Name        || "";   // road name from OSM
  var typeText     = segmentRecord.HighwayType || "";   // highway tag (e.g., residential, primary)
  var surfaceText  = segmentRecord.Surface     || "";   // surface tag (e.g., asphalt, gravel)
  var lanesText    = segmentRecord.Lanes       || "";   // number of lanes if provided
  var speedText    = segmentRecord.Maxspeed    || "";   // speed limit tag from OSM
  var onewayText   = segmentRecord.Oneway      || "";   // oneway flag from OSM
  var lengthMeters = segmentRecord.LengthMeters;        // numeric length in meters

  // build an HTML string for the popup with all key fields
  return (
    '<div style="min-width:200px;font-family:Arial, sans-serif;">' +
      '<div><strong>' + (nameText || "(no name)") + '</strong>' + wayLink + '</div>' +
      '<div>Segment ID: ' + (idText || "n/a") + '</div>' + // new line for ID
      '<div>Type: ' + (typeText || "unknown") + '</div>' +
      '<div>Surface: ' + (surfaceText || "unknown") + '</div>' +
      '<div>Lanes: ' + (lanesText || "n/a") + '</div>' +
      '<div>Speed: ' + (speedText || "n/a") + '</div>' +
      '<div>Oneway: ' + (onewayText || "n/a") + '</div>' +
      '<div>Length: ' + (isFinite(lengthMeters) ? lengthMeters + " m" : "n/a") + '</div>' +
    '</div>'
  );
}

// makes a button so the user can click to start the district export
function makeDistrictExportButton() {
  // create a plain HTML button element
  var exportButton = document.createElement("button");
  exportButton.innerText = "Export Road Segments for District";  // label on the button

  // position the button in the top-right corner of the page
  exportButton.style.position = "absolute";
  exportButton.style.top = "190px";
  exportButton.style.right = "10px";
  exportButton.style.zIndex = "1300";
  exportButton.style.background = "white";
  exportButton.style.padding = "6px";

  // clicking this button kicks off the export workflow
  exportButton.onclick = startDistrictExport;

  // attach the button to the page body so it becomes visible
  document.body.appendChild(exportButton);
}

// starts the whole process: check inputs, buffer district, query roads, draw, export
function startDistrictExport() {
  // reset the main segment store back to empty
  districtRoadSegments = {};
  // reset the segment ID counter so IDs start at 1 for each run
  districtSegmentCounter = 0;   // reset IDs each time we rebuild the set

  // make sure Turf.js is actually loaded before calling any of its functions
  if (typeof turf === "undefined") {
    alert("Error : Turf is not loaded .");
    return;
  }

  // grab the currently active district polygon from the global reference
  var activePolygon = window.currentDistrictLayer;
  if (!activePolygon) {
    // if there is no district polygon, there is nothing to buffer or query
    alert("Error : No district polygon is loaded .");
    return;
  }

  // convert the Leaflet polygon into a standard GeoJSON object
  var districtGeoJson = activePolygon.toGeoJSON();

  // build a buffered polygon around the district (3.219 km ≈ 2 miles)
  var bufferedDistrict = turf.buffer(districtGeoJson, 3.219, { units: "kilometers" });

  // compute a bounding box for the buffered polygon [minX, minY, maxX, maxY]
  var bbox = turf.bbox(bufferedDistrict);

  // assign the corners of the bounding box to named variables
  var west  = bbox[0], south = bbox[1], east  = bbox[2], north = bbox[3];

  // Leaflet wants [lat, lon] order, so create south-west and north-east corners
  var southWest = [south, west];
  var northEast = [north, east];
  var bounds = [southWest, northEast];

  // clear out the old bounding rectangle on the map if one already exists
  if (currentRangeBox) { map.removeLayer(currentRangeBox); }

  // draw a new rectangle on the map to show where the Overpass query is happening
  currentRangeBox = L.rectangle(bounds, {
    color: "red", weight: 2, fill: false, dashArray: "5,5"
  }).addTo(map);

  // attach a tooltip explaining what the rectangle represents
  currentRangeBox.bindTooltip(
    "Overpass download box for road segments around district + 2 miles",
    { permanent: false, direction: "center" }
  );

  // assemble the Overpass QL query: all highway ways in the buffered bounding box
  var overpassQuery =
    '[out:json][timeout:180];' +
    '(way["highway"](' + south + ',' + west + ',' + north + ',' + east + '););' +
    'out tags geom;';

  // call the Overpass API with a POST request containing the query
  fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: overpassQuery })
    .then(function (res) {
      // if the HTTP response is not OK, show a simple error and stop
      if (!res.ok) {
        alert("Error : Overpass server did not return data . Try again later .");
        return null;
      }
      // otherwise read the body as plain text
      return res.text();
    })
    .then(function (bodyText) {
      // bail out if the previous step already failed
      if (!bodyText) { return; }

      // attempt to parse the response text into JSON
      var jsonData;
      try { jsonData = JSON.parse(bodyText); }
      catch (e) { alert("Error : Overpass returned an invalid response ."); return; }

      // Overpass puts ways and other elements inside the elements array
      var waysList = (jsonData && jsonData.elements) ? jsonData.elements : [];

      // loop through each highway way record returned by Overpass
      for (var w = 0; w < waysList.length; w++) {
        var wayItem = waysList[w];

        // geometry holds the ordered list of points that make up the way
        var geomPoints = wayItem.geometry || [];
        // ways with fewer than 2 points cannot form a segment, so skip them
        if (geomPoints.length < 2) { continue; }

        // walk through each consecutive pair of geometry points and build a segment
        for (var j = 0; j < geomPoints.length - 1; j++) {
          var a = geomPoints[j];       // start point of the segment
          var b = geomPoints[j + 1];   // end point of the segment

          // compute the mid-point longitude/latitude for point-in-buffer testing
          var midLon = (Number(a.lon) + Number(b.lon)) / 2;
          var midLat = (Number(a.lat) + Number(b.lat)) / 2;

          // build a Turf point for that mid-point
          var midPoint = turf.point([midLon, midLat]);

          // only keep segments whose midpoints fall inside the buffered district
          if (!pointInsideBufferedArea(midPoint, bufferedDistrict)) { continue; }

          // build an undirected key so the segment is the same regardless of direction
          var segmentKey = makeUndirectedSegmentKey(a.lat, a.lon, b.lat, b.lon);

          // if this key does not exist yet, this is a brand-new segment
          if (!districtRoadSegments[segmentKey]) {
            // bump the global segment counter to assign a new unique integer
            districtSegmentCounter += 1;

            // create a record describing this segment and store it on the main map
            districtRoadSegments[segmentKey] = {
              SegmentId:   districtSegmentCounter,       // unique integer ID for this Start/End pair
              SegmentKey:  segmentKey,                   // stable text key (rounded endpoints)
              StartLat:    round6(a.lat),                // rounded lat/lon so keys stay consistent
              StartLon:    round6(a.lon),
              EndLat:      round6(b.lat),
              EndLon:      round6(b.lon),
              LengthMeters: Math.round(haversineMeters(a.lat, a.lon, b.lat, b.lon)), // segment length using haversine distance
              Name:        (wayItem.tags && wayItem.tags.name) || "",               // road name, default empty
              HighwayType: (wayItem.tags && wayItem.tags.highway) || "",            // road class (e.g., residential)
              Surface:     (wayItem.tags && wayItem.tags.surface) || "",            // surface type from OSM
              Lanes:       (wayItem.tags && wayItem.tags.lanes) || "",              // lane count from OSM
              Maxspeed:    (wayItem.tags && wayItem.tags.maxspeed) || "",           // speed limit from OSM
              Oneway:      (wayItem.tags && wayItem.tags.oneway) || "",             // oneway flag from OSM
              WayID:       "way/" + wayItem.id                                       // OSM ID prefix so an external link can be built
            };
          }
        }
      }

      // clone the full districtRoadSegments map so filtering can rebuild the view
      originalDistrictRoadSegments = JSON.parse(JSON.stringify(districtRoadSegments));

      // show the surface-type filter controls
      makeSegmentFilterBox();

      // draw all segments on the map based on the current districtRoadSegments set
      drawDistrictSegmentsOnMap();

      // export everything into an Excel file right after drawing
      saveDistrictSegmentsExcel("road segments around district.xlsx");
    })
    .catch(function () {
      // catch any network or unexpected errors and display a generic message
      alert("Error : Could not export road segments around the district .");
    });
}

// draws every saved district segment as a colored line and builds legend
function drawDistrictSegmentsOnMap() {
  // when a segment layer is already present, clear it from the map first
  if (currentDistrictSegLayer) {
    map.removeLayer(currentDistrictSegLayer);
    currentDistrictSegLayer = null;
  }

  // remove any existing legend control so a new one can be built
  if (surfaceLegendControl) {
    map.removeControl(surfaceLegendControl);
    surfaceLegendControl = null;
  }

  // create a fresh Leaflet layer group to hold all segment polylines
  var group = L.layerGroup();

  // array used to collect all endpoints for fitBounds
  var allBoundsPoints = [];

  // object that counts how many segments exist for each surface type
  var counts = {};

  // iterate through all stored segments in the districtRoadSegments map
  for (var key in districtRoadSegments) {
    if (!districtRoadSegments.hasOwnProperty(key)) continue;

    var seg = districtRoadSegments[key];

    // read numeric start and end coordinates from the segment record
    var startLat = Number(seg.StartLat);
    var startLon = Number(seg.StartLon);
    var endLat   = Number(seg.EndLat);
    var endLon   = Number(seg.EndLon);

    // check that both endpoints are valid finite numbers
    var okStart = isFinite(startLat) && isFinite(startLon);
    var okEnd   = isFinite(endLat)   && isFinite(endLon);
    if (!okStart || !okEnd) continue;

    // pick a line color based on the surface type (asphalt, gravel, etc.)
    var color = surfaceColor(seg.Surface);

    // create a Leaflet polyline from start to end
    var line = L.polyline([[startLat, startLon],[endLat, endLon]], { color: color, weight: 3, opacity: 0.9 });

    // popup + tooltip + click highlight
    var popupHtml = buildSegmentPopupHtml(seg);
    // attach a popup that shows detailed stats about the segment
    line.bindPopup(popupHtml);

    // build tooltip text that includes the Segment ID plus name/type
    var tooltipLabel = "ID " + (seg.SegmentId || "?");
    if (seg.Name) {
      // if a name exists, append it to the tooltip label
      tooltipLabel += " – " + seg.Name;
    } else if (seg.HighwayType) {
      // otherwise, show the highway type if it is available
      tooltipLabel += " – " + seg.HighwayType;
    }

    // attach a sticky tooltip so the basic information follows the mouse
    line.bindTooltip(tooltipLabel, { sticky: true });

    // when the line is clicked, make it stand out and restore the previous one
    line.on("click", function () {
      // the previously clicked line returns to its default style
      if (lastClickedSegmentLine) {
        lastClickedSegmentLine.setStyle({ weight: 3, opacity: 0.9 });
      }
      // the newly clicked line is drawn a little thicker and more opaque
      this.setStyle({ weight: 6, opacity: 1.0 });
      // remember this line as the most recent one clicked
      lastClickedSegmentLine = this;
    });

    // add the polyline into the layer group that will be added to the map
    line.addTo(group);

    // push both endpoints into the bounds array for zooming later
    allBoundsPoints.push([startLat, startLon]);
    allBoundsPoints.push([endLat, endLon]);

    // compute a label for the surface type, defaulting to "unknown"
    var label = "unknown";
    if (seg.Surface && String(seg.Surface).trim().length > 0) {
      label = String(seg.Surface).toLowerCase().trim();
    }

    // increment the count of segments for this surface label
    if (!counts[label]) counts[label] = 0;
    counts[label] = counts[label] + 1;
  }

  // store the new group and actually add it to the map
  currentDistrictSegLayer = group.addTo(map);

  // if any points exist, zoom the map to show all district segments
  if (allBoundsPoints.length > 0) {
    var latLngBounds = L.latLngBounds(allBoundsPoints);
    map.fitBounds(latLngBounds, { padding: [10, 10] });
  }

  // build legend from counts
  var countsCopy = counts;  // simple alias since the legend function closes over it

  // create a Leaflet control positioned in the bottom-right corner
  surfaceLegendControl = L.control({ position: "bottomright" });

  // define the onAdd callback that constructs the DOM content for the legend
  surfaceLegendControl.onAdd = function () {
    // root div that will hold everything
    var div = L.DomUtil.create("div");
    div.style.background = "white";
    div.style.padding = "8px";
    div.style.border = "1px solid #cccccc";
    div.style.borderRadius = "6px";
    div.style.fontFamily = "Arial, sans-serif";
    div.style.fontSize = "12px";
    div.style.lineHeight = "1.2em";
    div.style.maxHeight = "240px";
    div.style.overflowY = "auto";

    // build the HTML string for header and list of surface types
    var html = "";
    html += "<b>District Segments</b><br>";
    html += "<small>colored by surface</small>";
    html += '<hr style="margin:6px 0">';

    var any = false;   // flag to track whether any entries were added

    // loop through each surface type count and render a color box + label
    for (var name in countsCopy) {
      if (!countsCopy.hasOwnProperty(name)) continue;
      any = true;
      var n = countsCopy[name];
      var c = surfaceColor(name);   // color used for this surface type

      // each row shows a colored square and the surface name with count
      html += '<div style="display:flex;align-items:center;margin:2px 0;">';
      html +=   '<span style="display:inline-block;width:14px;height:14px;background:' + c + ';margin-right:6px;border:1px solid #999;"></span>';
      html +=   '<span style="flex:1">' + name + ' (' + n + ')</span>';
      html += '</div>';
    }

    // if no segments exist, show a simple message
    if (!any) { html += "<div>No segments found.</div>"; }

    // attach constructed HTML to the legend element
    div.innerHTML = html;
    return div;
  };

  // add the legend control to the map
  surfaceLegendControl.addTo(map);

  // compute a total count of all drawn segments and log it to the console
  var total = 0;
  for (var k in counts) { if (counts.hasOwnProperty(k)) { total = total + counts[k]; } }
  console.log("Colored district segments drawn:", total, counts);
}

// writes all collected district segments into an Excel file
function saveDistrictSegmentsExcel(fileName) {
  // build an array of row objects from the districtRoadSegments map
  var rows = [];
  for (var key in districtRoadSegments) {
    if (districtRoadSegments.hasOwnProperty(key)) {
      rows.push(districtRoadSegments[key]);
    }
  }

  // if nothing was collected, show a message and stop
  if (rows.length === 0) {
    alert("No road segments found within the district + 2 miles .");
    return;
  }

  // create a new SheetJS workbook
  var wb = XLSX.utils.book_new();

  // convert the rows array into a worksheet
  var ws = XLSX.utils.json_to_sheet(rows);

  // append the sheet to the workbook under a fixed name
  XLSX.utils.book_append_sheet(wb, ws, "DistrictSegments2mi");

  // write the workbook out to an .xlsx file on the client side
  XLSX.writeFile(wb, fileName);

  // notify that the export finished and what file name was used
  alert("Export complete : " + fileName);
}

// builds or updates the filter box filters by Surface
function makeSegmentFilterBox() {
  // if there is no original copy of segments, there is nothing to filter
  if (!originalDistrictRoadSegments) { return; }

  // figure out which surface types exist
  var surfaceTypeSeenMap = {};
  for (var segmentKey in originalDistrictRoadSegments) {
    if (!originalDistrictRoadSegments.hasOwnProperty(segmentKey)) { continue; }
    var segmentRecord = originalDistrictRoadSegments[segmentKey];

    // normalize surface type name to a lowercase trimmed string
    var surfaceTypeName = (segmentRecord && segmentRecord.Surface)
      ? String(segmentRecord.Surface).toLowerCase().trim()
      : "";

    // treat an empty surface string as "unknown" for grouping
    if (surfaceTypeName === "") { surfaceTypeName = "unknown"; }

    // mark this surface type as seen
    surfaceTypeSeenMap[surfaceTypeName] = true;
  }

  // make a sorted list of surface type names
  var surfaceTypeNamesList = [];
  for (var typeName in surfaceTypeSeenMap) {
    if (surfaceTypeSeenMap.hasOwnProperty(typeName)) {
      surfaceTypeNamesList.push(typeName);
    }
  }
  surfaceTypeNamesList.sort();   // keep the list sorted alphabetically for a cleaner UI

  // main container box
  var filterBoxContainer = document.getElementById("segment-filter-box");
  if (!filterBoxContainer) {
    // create a box if one does not already exist
    filterBoxContainer = document.createElement("div");
    filterBoxContainer.id = "segment-filter-box";
    filterBoxContainer.style.position = "absolute";
    filterBoxContainer.style.top = "250px";   
    filterBoxContainer.style.left = "10px";
    filterBoxContainer.style.zIndex = "1300";
    filterBoxContainer.style.background = "white";
    filterBoxContainer.style.padding = "6px";
    filterBoxContainer.style.border = "1px solid #aaa";
    filterBoxContainer.style.borderRadius = "4px";

    // attach the filter box to the page body
    document.body.appendChild(filterBoxContainer);
  }
  // clear it so we can rebuild
  filterBoxContainer.innerHTML = "";

  // title row with Hide/Show button
  var titleLine = document.createElement("div");
  titleLine.style.display = "flex";
  titleLine.style.alignItems = "center";
  titleLine.style.justifyContent = "space-between";
  titleLine.style.fontWeight = "bold";
  titleLine.style.marginBottom = "4px";

  // text label for the filter box title
  var titleText = document.createElement("span");
  titleText.textContent = "Surface Type Filter";

  // this holds all the buttons + checkboxes so we can collapse/expand it
  var contentDiv = document.createElement("div");
  contentDiv.id = "segment-filter-box-content";
  contentDiv.style.marginTop = "4px";
  contentDiv.style.display = "block"; // start expanded

  // small collapse/expand button
  var hideButton = document.createElement("button");
  hideButton.textContent = "Hide";
  hideButton.style.fontSize = "11px";
  hideButton.style.marginLeft = "8px";
  hideButton.onclick = function () {
    // toggle visibility of the main content area
    if (contentDiv.style.display === "none") {
      contentDiv.style.display = "block";
      hideButton.textContent = "Hide";
    } else {
      contentDiv.style.display = "none";
      hideButton.textContent = "Show";
    }
  };

  // assemble the top title bar
  titleLine.appendChild(titleText);
  titleLine.appendChild(hideButton);
  filterBoxContainer.appendChild(titleLine);
  filterBoxContainer.appendChild(contentDiv);

  // helper to build safe element ids from surface names
  function makeSafeId(text) {
    // replace characters that would be invalid in an id with underscores
    return "surface_" + text.replace(/[^a-z0-9_\-]/gi, "_");
  }

  // row with "Select All" / "Clear All" buttons
  var topButtonsRow = document.createElement("div");
  topButtonsRow.style.marginBottom = "6px";

  // button that checks every surface type checkbox
  var selectAllButton = document.createElement("button");
  selectAllButton.textContent = "Select All";
  selectAllButton.style.marginRight = "6px";
  selectAllButton.onclick = function () {
    // walk all surface types and set each checkbox to checked
    for (var i = 0; i < surfaceTypeNamesList.length; i++) {
      var id = makeSafeId(surfaceTypeNamesList[i]);
      var box = document.getElementById(id);
      if (box) { box.checked = true; }
    }
    // re-draw segments based on updated selection
    applySurfaceFilterNow();
  };

  // button that unchecks every surface type checkbox
  var clearAllButton = document.createElement("button");
  clearAllButton.textContent = "Clear All";
  clearAllButton.onclick = function () {
    // walk all surface types and set each checkbox to unchecked
    for (var i = 0; i < surfaceTypeNamesList.length; i++) {
      var id = makeSafeId(surfaceTypeNamesList[i]);
      var box = document.getElementById(id);
      if (box) { box.checked = false; }
    }
    // re-draw segments based on updated selection
    applySurfaceFilterNow();
  };

  // attach the select/clear buttons to the collapsible content area
  topButtonsRow.appendChild(selectAllButton);
  topButtonsRow.appendChild(clearAllButton);
  // important: these go inside the collapsible content
  contentDiv.appendChild(topButtonsRow);

  // one checkbox per surface type
  for (var i = 0; i < surfaceTypeNamesList.length; i++) {
    var thisSurfaceTypeName = surfaceTypeNamesList[i];

    // each surface type gets a label that wraps the checkbox and its text
    var checkboxRow = document.createElement("label");
    checkboxRow.style.display = "block";
    checkboxRow.style.margin = "2px 0";

    // checkbox element that controls visibility for this surface type
    var checkboxElement = document.createElement("input");
    checkboxElement.type = "checkbox";
    checkboxElement.id = makeSafeId(thisSurfaceTypeName);
    checkboxElement.checked = true; // show everything by default

    // when a box is toggled, reapply the filter
    checkboxElement.onchange = applySurfaceFilterNow;

    // text node that shows the surface name next to the checkbox
    var labelText = document.createTextNode(" " + thisSurfaceTypeName);

    // assemble the row for this surface type
    checkboxRow.appendChild(checkboxElement);
    checkboxRow.appendChild(labelText);

    //  checkboxes live inside the collapsible content
    contentDiv.appendChild(checkboxRow);
  }

  // same filtering logic 
  applySurfaceFilterNow();

  // inner helper to build a filtered segment set and redraw the map
  function applySurfaceFilterNow() {
    // map of surface types that are currently selected (checkbox is checked)
    var selectedSurfaceTypesMap = {};

    // record all surface types that have their checkboxes enabled
    for (var j = 0; j < surfaceTypeNamesList.length; j++) {
      var typeLabel = surfaceTypeNamesList[j];
      var boxId = makeSafeId(typeLabel);
      var boxRef = document.getElementById(boxId);
      if (boxRef && boxRef.checked) {
        selectedSurfaceTypesMap[typeLabel] = true;
      }
    }

    // build a new segment set that includes only the selected surface types
    var filteredSegmentsToDraw = {};
    for (var segmentKey in originalDistrictRoadSegments) {
      if (!originalDistrictRoadSegments.hasOwnProperty(segmentKey)) { continue; }

      var savedSegmentRecord = originalDistrictRoadSegments[segmentKey];

      // grab the surface string and normalize it
      var savedSurface = (savedSegmentRecord && savedSegmentRecord.Surface)
        ? String(savedSegmentRecord.Surface).toLowerCase().trim()
        : "";

      // treat empty surfaces as "unknown" so they match that checkbox
      if (savedSurface === "") { savedSurface = "unknown"; }

      // include this segment only if its surface type is selected
      if (selectedSurfaceTypesMap[savedSurface]) {
        filteredSegmentsToDraw[segmentKey] = savedSegmentRecord;
      }
    }

    // swap the main segment store with the filtered result
    districtRoadSegments = filteredSegmentsToDraw;

    // redraw the map based on the new collection
    drawDistrictSegmentsOnMap();
  }
}

// show the export button on page load
makeDistrictExportButton();

// References: ChatGPT, https://turfjs.org/docs/#buffer, https://turfjs.org/docs/#bbox, https://turfjs.org/docs/#booleanPointInPolygon,
// https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL, https://overpass-turbo.eu/,
// https://wiki.openstreetmap.org/wiki/Key:highway, https://wiki.openstreetmap.org/wiki/Key:surface,
// https://wiki.openstreetmap.org/wiki/Key:lanes, https://wiki.openstreetmap.org/wiki/Key:maxspeed,
// https://wiki.openstreetmap.org/wiki/Key:oneway, https://leafletjs.com/reference.html#polyline,
// https://leafletjs.com/reference.html#rectangle, https://leafletjs.com/reference.html#control,
// https://leafletjs.com/reference.html#layergroup, https://leafletjs.com/reference.html#map-fitbounds,
// https://docs.sheetjs.com/, https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API,
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/parse
