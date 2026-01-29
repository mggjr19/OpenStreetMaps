package pickuppoints;

import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;
import java.util.List;

@RestController
public class PickupController {

    @GetMapping("/pickup-points")
    public List<CsvReader.PickupPoint> getPickupPoints() {
        String filePath = "/Users/jackcowan/Library/CloudStorage/OneDrive-SlipperyRockUniversityofPA/Software Engineering/Project/PickupPoints.csv";
        return CsvReader.readPickupPoints(filePath);
    }

    @PostMapping("/addLink")
    public ResponseEntity<String> addLink(@RequestBody LinkRequest request) {
        System.out.println("Adding link: " + request.fromId + " → " + request.toId);
        // TODO: Save to memory or database
        return ResponseEntity.ok("Link added");
    }

    @DeleteMapping("/removeLink")
    public ResponseEntity<String> removeLink(@RequestBody LinkRequest request) {
        System.out.println("Removing link: " + request.fromId + " → " + request.toId);
        // TODO: Remove from memory or database
        return ResponseEntity.ok("Link removed");
    }

    public static class LinkRequest {
        public String fromId;
        public String toId;
    }
}
// task #30 update reference: Microsoft co-pilot 