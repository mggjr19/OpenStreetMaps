
var MAX_SAVED_ROUTES = 30;
var savedRoutes = [];

function saveRoute(name, pts) {
    savedRoutes.push({ name, pts });
}