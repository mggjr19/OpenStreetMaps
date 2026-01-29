// globals.js – starts the map, holds shared global state.

// Link Mode + selection + simple route preview state
let linkMode = false;          // tracks if Link Mode is currently active or not
let selectedPoints = [];       // holds pickup points that are part of the current route
let routeLine = null;          // holds the Leaflet polyline used to preview the current route

// changed script for task #30. 
const BUS_CAPACITY = 50;       // base bus capacity used for color warnings and limits

// Initialize map centered on Lakeview, PA
const map = L.map('map').setView([41.4063, -80.0834], 10); // create Leaflet map and set initial center/zoom

// add OpenStreetMap tiles as the map background
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,                                        // maximum zoom level allowed
  attribution: '&copy; OpenStreetMap contributors'   // attribution text required by OSM
}).addTo(map);                                       // attach this tile layer to the map

// Leaflet Routing Machine control 
let routingControl = null;     // placeholder for a routing control if/when it is used

// student bus count box (bottom-left)
const studentCounterBox = L.control({ position: "bottomleft" }); // custom Leaflet control near bottom-left
studentCounterBox.onAdd = function () {
  const div = L.DomUtil.create("div", "student-counter"); // create a container div with a CSS class
  div.style.background = "white";                        // white background so text is easy to read
  div.style.padding = "6px";                             // inner spacing around the text
  div.style.border = "1px solid #ccc";                   // subtle gray border
  div.style.borderRadius = "4px";                        // rounded corners for a softer look
  div.style.fontFamily = "Arial";                        // standard font for consistency
  div.style.fontSize = "13px";                           // readable font size
  div.innerHTML = "<strong>Students on Bus:</strong> 0"; // initial label and starting count of zero
  return div;                                            // Leaflet will add this element to the map
};

// drop off option claude.AI

studentCounterBox.addTo(map); // add the student counter control onto the map

// Add Drop Off button as a separate control next to student counter
const dropOffBox = L.control({ position: "bottomleft" }); // another control in the same corner
dropOffBox.onAdd = function () {
  const div = L.DomUtil.create("div");           // container for the drop-off button
  div.style.background = "white";               // white background similar to the counter box
  div.style.padding = "6px";                    // padding for comfortable spacing
  div.style.border = "1px solid #ccc";          // subtle border around the box
  div.style.borderRadius = "4px";               // rounded corners to match the counter box
  div.style.marginTop = "5px";                  // small gap above, so it sits under the counter

  const dropOffBtn = document.createElement("button"); // actual "Drop Off Students" button
  dropOffBtn.id = "drop-off-btn";                      // id in case other code wants to find it
  dropOffBtn.innerText = "Drop Off Students";          // text label displayed on the button
  dropOffBtn.style.padding = "5px 10px";               // padding to make it look like a proper button
  dropOffBtn.style.background = "#ff9800";             // orange background color
  dropOffBtn.style.color = "white";                    // white text for contrast
  dropOffBtn.style.border = "none";                    // remove default button border
  dropOffBtn.style.borderRadius = "4px";               // rounded corners
  dropOffBtn.style.cursor = "pointer";                 // pointer cursor when hovering
  dropOffBtn.style.fontFamily = "Arial";               // match the font to the other controls
  dropOffBtn.style.fontSize = "12px";                  // smaller font to keep it compact
  dropOffBtn.style.fontWeight = "bold";                // bold text to stand out
  dropOffBtn.style.width = "100%";                     // full width so it fills the box

  // simple hover effect: darken the background on mouse over
  dropOffBtn.onmouseover = function() {
    this.style.background = "#e68900";                 // slightly darker orange
  };
  // restore original background on mouse out
  dropOffBtn.onmouseout = function() {
    this.style.background = "#ff9800";                 // original orange
  };

  // when the button is clicked, open the school selection modal
  dropOffBtn.onclick = function() {
    openDropOffSchoolSelector();                       // trigger the drop-off school selection workflow
  };

  div.appendChild(dropOffBtn);                         // put the button inside the box
  return div;                                          // Leaflet will add this to the map
};
dropOffBox.addTo(map);                                 // show the drop-off control on the map


// this layer holds pickup markers so they can be hidden/shown together
var pickupMarkersLayer = L.layerGroup().addTo(map);    // group for all pickup point markers

// this remembers if pickup markers are visible right now
var pickupMarkersVisible = true;                       // simple flag to track visibility state

// task drop off route within route, multiple schools, referenced claude.AI

// ============================================
// ENHANCED DROP-OFF SYSTEM - Added Code
// ============================================

// NEW: Track drop-offs and remaining students
let droppedOffStudents = []; // array of pickup point objects that have already been dropped off
let currentSegment = 0;      // index-like tracker for route segments that have been completed

// Replace the existing drop-off button onclick with this new function
function openDropOffSchoolSelector() {
  // if there are no selected points, there are no students on the bus
  if (selectedPoints.length === 0) {
    alert("No students on the bus to drop off!");
    return;
  }

  // build a filtered list of students who are still on the bus (not dropped off yet)
  const studentsOnBus = selectedPoints.filter(p => !droppedOffStudents.includes(p));
  const schoolCounts = {};  // map of school name -> total students going there

  // count how many students are on board for each school
  studentsOnBus.forEach(point => {
    // try different possible property names for school name, default if missing
    const schoolName = point.schoolName || point['School Name'] || 'Unknown School';
    // read the number of students at this pickup point (demand)
    const students = parseInt(point.demand || point.Demand || 0);
    
    // initialize this school in the map if not seen before
    if (!schoolCounts[schoolName]) {
      schoolCounts[schoolName] = 0;
    }
    // add this point's students to that school's total
    schoolCounts[schoolName] += students;
  });

  // if no schools were found in the data, show a message and stop
  if (Object.keys(schoolCounts).length === 0) {
    alert("No students with assigned schools found!");
    return;
  }

  // Create modal to select which school to drop off at
  createDropOffModal(schoolCounts); // show the dialog with one button per school
}

function createDropOffModal(schoolCounts) {
  // Remove existing modal if any (clean up older instance)
  const existing = document.getElementById('dropoff-modal');
  if (existing) existing.remove();

  // main modal container
  const modal = document.createElement('div');
  modal.id = 'dropoff-modal';      // id to identify this element
  modal.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: white;
    border: 2px solid #333;
    border-radius: 8px;
    padding: 20px;
    z-index: 10000;
    box-shadow: 0 4px 20px rgba(0,0,0,0.3);
    font-family: Arial, sans-serif;
    min-width: 320px;
    max-width: 500px;
  `; // basic centered popup styling

  // title at the top of the modal
  const title = document.createElement('h3');
  title.textContent = 'Select School for Drop-Off'; // heading text
  title.style.marginTop = '0';                      // remove extra space at top
  title.style.marginBottom = '15px';               // add space below the title
  title.style.color = '#333';                      // dark text color
  modal.appendChild(title);                        // attach to modal

  // short info line explaining the choices
  const info = document.createElement('p');
  info.textContent = 'Choose which school to drop students off at:'; // instructions
  info.style.marginBottom = '15px';                                  // spacing after paragraph
  info.style.fontSize = '13px';                                      // smaller text
  info.style.color = '#666';                                         // gray text color
  modal.appendChild(info);                                           // attach to modal

  // Create button for each school
  Object.entries(schoolCounts).forEach(([schoolName, count]) => {
    const schoolBtn = document.createElement('button'); // button for this school
    schoolBtn.textContent = `${schoolName} (${count} students)`; // label with school name + count
    schoolBtn.style.cssText = `
      display: block;
      width: 100%;
      padding: 12px;
      margin-bottom: 10px;
      background: #4CAF50;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
      font-weight: bold;
      transition: background 0.2s;
    `; // make each button large and easy to click
    
    // hover effect: slightly darker green
    schoolBtn.onmouseover = () => schoolBtn.style.background = '#45a049';
    // restore base color when mouse leaves
    schoolBtn.onmouseout = () => schoolBtn.style.background = '#4CAF50';
    
    // when a school is chosen, perform drop-off logic and close modal
    schoolBtn.onclick = () => {
      dropOffAtSchool(schoolName, count); // drop students for this school
      document.body.removeChild(modal);   // remove modal from the page
      document.body.removeChild(overlay); // remove overlay behind the modal
    };
    
    modal.appendChild(schoolBtn);         // add this school's button inside the modal
  });

  // Cancel button to close the modal without changes
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';       // label for the cancel action
  cancelBtn.style.cssText = `
    display: block;
    width: 100%;
    padding: 10px;
    margin-top: 10px;
    background: #999;
    color: white;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    font-size: 13px;
  `;
  // simple close behavior for cancel
  cancelBtn.onclick = () => {
    document.body.removeChild(modal);     // remove modal
    document.body.removeChild(overlay);   // remove overlay
  };
  modal.appendChild(cancelBtn);           // add cancel button under school buttons

  // Create overlay background (dimmed screen behind modal)
  const overlay = document.createElement('div');
  overlay.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0,0,0,0.5);
    z-index: 9999;
  `; // dark transparent layer under modal
  overlay.onclick = () => {
    document.body.removeChild(modal);     // clicking outside also closes the modal
    document.body.removeChild(overlay);
  };

  // add overlay first, then the modal on top
  document.body.appendChild(overlay);
  document.body.appendChild(modal);
}

function dropOffAtSchool(schoolName, studentCount) {
  // Filter out students going to this specific school who have not been dropped off yet
  const studentsToDropOff = selectedPoints.filter(p => {
    const pSchool = p.schoolName || p['School Name']; // read school from the point
    return pSchool === schoolName && !droppedOffStudents.includes(p);
  });

  // if nothing matched, show a message and stop
  if (studentsToDropOff.length === 0) {
    alert(`No students found for ${schoolName}!`);
    return;
  }

  // Mark these students as dropped off (append to the global list)
  droppedOffStudents.push(...studentsToDropOff);

  // Update visual indicators (change route color for completed segment)
  if (routeLine && currentSegment > 0) {
    // Change the previous segment to a different color/style to show progress
    routeLine.setStyle({ 
      color: 'green',           // show a green line for completed segments
      dashArray: '10, 5',       // dashed pattern to distinguish from active route
      opacity: 0.6              // slightly transparent
    });
  }

  currentSegment++; // move to the next segment index

  // Recalculate remaining students after this drop-off
  updateStudentCounter();

  // Show confirmation with breakdown
  const remaining = calculateRemainingStudents(); // compute how many are still on the bus
  alert(
    `✅ Dropped off ${studentCount} students at ${schoolName}\n\n` +
    `🚌 ${remaining} students remaining on bus\n\n` +
    `Route continues with remaining students.`
  );

  // If all students dropped off, offer to complete route
  if (remaining === 0) {
    if (confirm('All students dropped off! Ready to save this route?')) {
      // Trigger save route function if it exists
      if (typeof saveLinkModeRoute === 'function') {
        saveLinkModeRoute(); // call the save function from the routes logic
      }
    }
  }
}

function calculateRemainingStudents() {
  let total = 0; // running total of students still on the bus
  selectedPoints.forEach(point => {
    // ignore points that have already been dropped off
    if (!droppedOffStudents.includes(point)) {
      const students = parseInt(point.demand || point.Demand || 0); // read demand from the point
      total += isNaN(students) ? 0 : students;                      // add if valid, else add zero
    }
  });
  return total; // final count of remaining students
}

function updateStudentCounter() {
  const remaining = calculateRemainingStudents();           // current students still on the bus
  const box = document.querySelector(".student-counter");   // find the counter UI box
  if (box) {
    box.innerHTML = `<strong>Students on Bus:</strong> ${remaining}`; // update the text
    
    // Color coding based on capacity
    if (remaining >= BUS_CAPACITY) {
      // bus at or over capacity: highlight in red shades
      box.style.background = "#ffcccc";
      box.style.borderColor = "#ff0000";
    } else if (remaining > BUS_CAPACITY * 0.8) {
      // bus near capacity: highlight in yellow shades
      box.style.background = "#fff3cd";
      box.style.borderColor = "#ffc107";
    } else {
      // comfortable range: use default styling
      box.style.background = "white";
      box.style.borderColor = "#ccc";
    }
  }
}

// Helper function to reset drop-off tracking when starting new route
function resetDropOffTracking() {
  droppedOffStudents = []; // clear the list of students already dropped off
  currentSegment = 0;      // reset route segment tracker back to the beginning
  updateStudentCounter();  // refresh the counter UI to show the new state
}

// task #75 reference claude.AI,
// --- Bus Route Settings Script ---

let routeCapacity = 50;  // default route capacity value used for prompts
let routeMaxTime = 60;   // default max route time in minutes
let settingsAsked = false; // tracks whether settings prompts have already been shown

function askRouteSettings() {
  // ask for bus capacity, using current value as default
  const capacity = prompt("Enter bus capacity (students):", routeCapacity);
  if (capacity === null) return false; // if cancelled, stop and signal failure

  // ask for maximum travel time, again with current value as default
  const maxTime = prompt("Enter max travel time (minutes):", routeMaxTime);
  if (maxTime === null) return false; // if cancelled, stop and signal failure

  // parse inputs, fall back to safe defaults if parsing fails
  routeCapacity = parseInt(capacity, 10) || 50;
  routeMaxTime = parseInt(maxTime, 10) || 60;

  // expose these values globally so other scripts can read them
  window.BUS_CAPACITY = routeCapacity;
  window.ROUTE_MAX_TIME = routeMaxTime;

  // show a summary so the person sees what was applied
  alert(`✅ Settings Applied:\nCapacity: ${routeCapacity} students\nMax Time: ${routeMaxTime} minutes`);
  return true; // indicate that settings were successfully applied
}

function checkSettings() {
  // only ask for settings the first time this is called
  if (!settingsAsked) {
    settingsAsked = askRouteSettings(); // show prompts and remember the result
    return settingsAsked;               // return whether configuration succeeded
  }
  return true;                          // subsequent calls succeed immediately
}

function startRoute() {
  // ensure settings are in place before starting a route
  if (!checkSettings()) {
    console.log("Route setup cancelled."); // log if the prompts were cancelled
    return;
  }
  // placeholder for where route logic might begin
  console.log(`Starting route with capacity ${routeCapacity} and max time ${routeMaxTime}...`);
}

// --- Make it usable without HTML file ---
(function init() {
  // Create a simple button directly in the page
  const btn = document.createElement("button"); // button that starts the route
  btn.textContent = "Start Route";              // label for the button
  btn.style = `
    position: fixed;
    top: 100px;       
    right: 20px;
    padding: 10px 15px;
    background: #007bff;
    color: white;
    border: none;
    border-radius: 6px;
    font-size: 16px;
    cursor: pointer;
    z-index: 9999;
  `;                                            // styling to keep it visible on top-right
  btn.onclick = startRoute;                    // when clicked, run the startRoute function

  document.body.appendChild(btn);              // add the button to the page DOM

  console.log("Bus Route Settings ready — click 'Start Route' in the corner!");
})(); // immediately-invoked function expression to set things up on load


// References: ChatGPT, https://leafletjs.com/reference.html, 
// https://leafletjs.com/examples/quick-start/, https://openstreetmap.org/, 
// https://developer.mozilla.org/en-US/docs/Web/API/Document_Object_Model, 
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference
