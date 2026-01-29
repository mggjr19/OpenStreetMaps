// ui.js –  utilities to create boxes, legends, progress bars.

// creates a button box that toggles all pickup markers on the map
function makePickupMarkersToggle() {
  // if the pickup toggle box already exists, skip creating another one
  if (document.getElementById("pickup-toggle-box")) return;

  // create a container div for the pickup marker toggle UI
  var box = document.createElement("div");
  // set a stable id so the element can be looked up later
  box.id = "pickup-toggle-box";
  // position the box in the top-right area of the map
  box.style.position = "absolute";
  box.style.top = "220px";
  box.style.right = "10px";
  // keep the box above most other elements
  box.style.zIndex = "1300";
  // give the box a white background so it stands out from the map
  box.style.background = "white";
  // add some padding so the contents are not flush against the border
  box.style.padding = "6px";
  // add a light border around the box
  box.style.border = "1px solid #aaa";
  // slightly round the corners of the box
  box.style.borderRadius = "4px";

  // create the actual toggle button element
  var btn = document.createElement("button");
  // give the button an id in case other code needs to reference it
  btn.id = "pickup-toggle-btn";
  // set the initial label based on whether pickup markers are currently visible
  btn.innerText = pickupMarkersVisible ? "Hide Pickup Markers" : "Show Pickup Markers";

  // define what happens when the toggle button is clicked
  btn.onclick = function () {
    // flip the boolean that tracks whether pickup markers should be visible
    pickupMarkersVisible = !pickupMarkersVisible;

    // if markers should be visible, add the layer and update the label
    if (pickupMarkersVisible) {
      pickupMarkersLayer.addTo(map);
      btn.innerText = "Hide Pickup Markers";
    } else {
      // if markers should be hidden, remove the layer and update the label
      map.removeLayer(pickupMarkersLayer);
      btn.innerText = "Show Pickup Markers";
    }
  };

  // place the button inside the container box
  box.appendChild(btn);
  // attach the container box to the main document so it appears on the page
  document.body.appendChild(box);
}

// creates the right-side feature button panel (currently just the Link Mode toggle)
function buildFeatureButtons() {
  // if the feature button container already exists, skip creating another one
  if (document.getElementById("featureButtons")) return;

  // create a container div that will hold the feature buttons
  const btnContainer = document.createElement("div");
  // assign a fixed id so other code can find this container
  btnContainer.id = "featureButtons";
  // position the container in the upper-right corner of the map
  btnContainer.style.position = "absolute";
  btnContainer.style.top = "40px";
  btnContainer.style.right = "10px";
  // keep the buttons above most other elements
  btnContainer.style.zIndex = "1001";
  // give the container a white background so buttons are readable
  btnContainer.style.background = "white";
  // add a little padding inside the container around its contents
  btnContainer.style.padding = "5px";

  // attach the container to the document so it shows up on the page
  document.body.appendChild(btnContainer);

  // create the Link Mode toggle button
  const btn2 = document.createElement("button");
  // set the initial label for Link Mode as OFF
  btn2.innerText = "Link Mode: OFF";

  // define what happens when the Link Mode button is clicked
  btn2.onclick = function () {
    // flip the global linkMode flag between true and false
    linkMode = !linkMode;
    // update the button label to match the current Link Mode state
    btn2.innerText = `Link Mode: ${linkMode ? "ON" : "OFF"}`;
    // clear the list of selected points whenever Link Mode is toggled
    selectedPoints = [];
    // if a route line is currently drawn, remove it from the map and reset the reference
    if (routeLine) {
      map.removeLayer(routeLine);
      routeLine = null;
    }
  };

  // add the Link Mode button into the feature button container
  btnContainer.appendChild(btn2);
  // insert a line break after the button so future buttons can appear on a new line
  btnContainer.appendChild(document.createElement("br"));
}

// References: ChatGPT, https://leafletjs.com/reference.html#layergroup, https://leafletjs.com/reference.html#map-addlayer, https://leafletjs.com/reference.html#map-removelayer,
// https://leafletjs.com/reference.html#control, https://leafletjs.com/reference.html#control-positions,
// https://developer.mozilla.org/en-US/docs/Web/API/Document/createElement, https://developer.mozilla.org/en-US/docs/Web/API/Element/appendChild,
// https://developer.mozilla.org/en-US/docs/Web/API/GlobalEventHandlers/onclick, https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/style,
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Template_literals
