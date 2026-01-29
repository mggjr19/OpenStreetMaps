// districts.js – type-a-district + fetch district polygon (PASDA) + fit bounds.

// holds the polygon so it can be removed before drawing a new one
var currentDistrictLayer = null; // keeps track of the current district shape drawn on the map

// still keep this so existing references don't break
var districtRows = []; // placeholder array kept for compatibility with older code that expects districtRows

/* ============================================================
   UI: small box where user can type district + county
   ============================================================ */

function makeDistrictDropdown() {
  // Instead of a real <select>, we now create a small input box.
  // We keep the function name so any existing calls still work.

  // create the outer container box for the district controls
  var box = document.createElement("div");
  box.id = "districtControlBox";              // give the box an id so it can be found if needed
  box.style.position = "absolute";            // position it on top of the map
  box.style.top = "30px";                     // vertical offset from the top of the page
  box.style.left = "100px";                   // horizontal offset from the left
  box.style.zIndex = "1200";                  // keep it above the map tiles
  box.style.backgroundColor = "white";        // white background for readability
  box.style.padding = "6px";                  // small padding inside the box
  box.style.border = "1px solid #aaa";        // light gray border around the box
  box.style.borderRadius = "4px";             // slightly rounded corners
  box.style.fontFamily = "Arial, sans-serif"; // basic readable font
  box.style.fontSize = "12px";                // small text size to keep it compact
  box.style.boxShadow = "0 1px 4px rgba(0,0,0,0.3)"; // subtle shadow to make it stand out

  // simple title
  var title = document.createElement("div");  // create a label area at the top of the box
  title.textContent = "School District Lookup"; // title text shown in the control box
  title.style.fontWeight = "bold";           // make the title text bold
  title.style.marginBottom = "4px";          // add a little space below the title
  box.appendChild(title);                    // attach the title to the main box

  // row for district name
  var row1 = document.createElement("div");  // container for the district input row
  row1.style.marginBottom = "4px";           // space below this row before the next one

  var labelDistrict = document.createElement("label"); // label describing the district input
  labelDistrict.textContent = "District: ";
  labelDistrict.htmlFor = "districtNameInput";         // ties the label to the input by id

  var inputDistrict = document.createElement("input"); // text box where the district name is typed
  inputDistrict.type = "text";
  inputDistrict.id = "districtNameInput";              // id used later to read the value
  inputDistrict.placeholder = "e.g. Lakeview";         // hint text shown inside the input
  inputDistrict.style.width = "180px";                 // fixed width so the layout looks neat

  // add the label and input into the first row
  row1.appendChild(labelDistrict);
  row1.appendChild(inputDistrict);
  box.appendChild(row1);                               // attach the row to the main box

  // row for county name
  var row2 = document.createElement("div");  // container for the county input row
  row2.style.marginBottom = "4px";           // small space below this row

  var labelCounty = document.createElement("label"); // label for the county input
  labelCounty.textContent = "County: ";
  labelCounty.htmlFor = "countyNameInput";           // links label to the county input

  var inputCounty = document.createElement("input"); // text box for the county name
  inputCounty.type = "text";
  inputCounty.id = "countyNameInput";                // id used later to read the value
  inputCounty.placeholder = "e.g. Mercer";           // hint text for what to type
  inputCounty.style.width = "180px";                 // same width so it lines up with district input

  // add the label and input into the second row
  row2.appendChild(labelCounty);
  row2.appendChild(inputCounty);
  box.appendChild(row2);                             // attach the row to the main box

  // row for the button
  var row3 = document.createElement("div");          // container for the button

  var button = document.createElement("button");     // button that triggers the district drawing
  button.textContent = "Draw District";              // text shown on the button
  button.style.padding = "3px 8px";                  // small padding for a simple button look
  button.style.fontSize = "12px";                    // match the text size with the rest of the box
  button.onclick = function () {                     // click handler when the button is pressed
    drawDistrictFromInputs();                        // read input values and draw the district
  };

  row3.appendChild(button);                          // add the button into its row
  box.appendChild(row3);                             // attach the row to the main box

  // optional hint
  var hint = document.createElement("div");          // extra text explaining how to use the box
  hint.style.marginTop = "4px";                      // space above the hint text
  hint.style.fontSize = "11px";                      // slightly smaller text for the hint
  hint.style.color = "#555";                         // gray text so it looks secondary
  hint.innerHTML = "Type district + county and click Draw.<br>Example: <em>Lakeview / Mercer</em>";
  // add the hint under the button
  box.appendChild(hint);

  // finally, attach the entire box to the page so it appears on top of the map
  document.body.appendChild(box);

  // If a default district and county are ever desired, this block could be uncommented:
  // inputDistrict.value = "Lakeview";
  // inputCounty.value = "Mercer";
  // drawDistrictFromInputs();
}

// This used to load Districts.xlsx into the dropdown.
// Now we keep the function name so existing calls don't break,
// but we leave it empty because we are letting the user type
// the district instead of using a hard-coded Excel file.
function loadDistrictsExcel() {
  // No-op: we don't automatically load Districts.xlsx anymore.
  // The user will type the district and county in the box instead.
}

/* ============================================================
   Helper: read the text inputs and call drawDistrict
   ============================================================ */

function drawDistrictFromInputs() {
  // grab what the user typed
  var districtInput = document.getElementById("districtNameInput"); // reference to the district text box
  var countyInput   = document.getElementById("countyNameInput");   // reference to the county text box

  // if the inputs are missing, something is wrong with the UI setup
  if (!districtInput || !countyInput) {
    alert("District input box not found on the page.");
    return; // stop if the controls cannot be found
  }

  // trim whitespace from both inputs to get clean strings
  var dName = districtInput.value.trim();
  var cName = countyInput.value.trim();

  // make sure both fields have been filled in
  if (!dName || !cName) {
    alert("Please type both a District and a County name.");
    return; // do nothing if one or both fields are empty
  }

  // build a fake "row" object so we can reuse the existing drawDistrict logic
  var row = {
    DistrictName: dName, // store the district name under the expected property
    CountyName: cName    // store the county name under the expected property
  };

  // pass this row into drawDistrict, which handles the PASDA request and map drawing
  drawDistrict(row);
}

/* ============================================================
   Draw one district polygon using PASDA
   ============================================================ */

// builds a PASDA query from one Excel-style row and draws the polygon
function drawDistrict(row) {
  // pull out district and county, ensuring they are strings without extra spaces
  var districtName = row.DistrictName ? String(row.DistrictName).trim() : "";
  var countyName   = row.CountyName ? String(row.CountyName).trim() : "";

  // validate that both required values are present
  if (districtName === "" || countyName === "") {
    alert("Error: Missing DistrictName or CountyName.");
    return; // stop if the information is incomplete
  }

  // PASDA map service for Pennsylvania school district polygons
  var service = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/PennDOT/MapServer/11/query";

  // escape single quotes and uppercase county to match PASDA's CTY_NAME
  var safeD = districtName.replace(/'/g, "''");       // doubles single quotes for SQL-style safe string
  var safeC = countyName.replace(/'/g, "''").toUpperCase(); // uppercase county name for CTY_NAME comparison

  // build a WHERE clause that matches district name (prefix match) and county name exactly
  var where = "UPPER(SCHOOL_DIS) LIKE UPPER('" + safeD + "%') AND CTY_NAME='" + safeC + "'";

  // assemble the full PASDA query URL in GeoJSON format with geometry included
  var url = service
    + "?f=geojson"
    + "&where=" + encodeURIComponent(where)
    + "&outFields=*"
    + "&returnGeometry=true"
    + "&outSR=4326";

  // send the HTTP request to PASDA to get the district polygon
  fetch(url)
    .then(function (res) { return res.json(); }) // convert the response into a JSON object
    .then(function (geo) {
      // check if there is at least one feature in the returned GeoJSON
      if (!geo || !geo.features || geo.features.length === 0) {
        alert("Error: District polygon not found for " + districtName + " in " + countyName + " County.");
        return; // stop if nothing matched the search
      }

      // remove old district polygon if it exists
      if (currentDistrictLayer) {
        map.removeLayer(currentDistrictLayer); // clear the previous district layer from the map
      }

      // draw the new district polygon
      currentDistrictLayer = L.geoJSON(geo, {
        color: "blue",        // outline color for the district
        weight: 2,            // thickness of the outline
        fillOpacity: 0.08     // light fill so the map underneath is still visible
      }).addTo(map);          // add the polygon layer to the Leaflet map

      // zoom the map to fit the district
      map.fitBounds(currentDistrictLayer.getBounds()); // adjust the view so the full district is visible
    })
    .catch(function (err) {
      // log any network or parsing errors to the console for debugging
      console.log(err);
      // show a simple message so the person knows something went wrong
      alert("Error: Could not load the district polygon right now.");
    });
}

// build the UI on load 
makeDistrictDropdown();   // create the small control box for district/county inputs
loadDistrictsExcel();     // now just a no-op, kept so nothing else breaks

// References: ChatGPT, https://leafletjs.com/, https://sheetjs.com/, https://docs.sheetjs.com/, 
// https://www.pasda.psu.edu/, https://mapservices.pasda.psu.edu/server/rest/services/pasda/PennDOT/MapServer,
// https://developers.arcgis.com/rest/services-reference/enterprise/query-feature-service-layer/,
// https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
