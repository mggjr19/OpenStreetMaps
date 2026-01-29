package pickuppoints;

import java.io.*;
import java.util.*;

public class CsvReader {
	public static class PickupPoint {
        public String name;
        public double latitude;
        public double longitude;
        public int demand;
        public String address;
        public String school;

        public PickupPoint(String name, double latitude, double longitude, int demand, String address, String school) {
            this.name = name;
            this.latitude = latitude;
            this.longitude = longitude;
            this.demand = demand;
            this.address = address;
            this.school = school;
        }

        @Override
        public String toString() {
            return name + " → (" + latitude + ", " + longitude + ") → " + demand + " students → " + school;
        }
    }

    public static List<PickupPoint> readPickupPoints(String filePath) {
        List<PickupPoint> points = new ArrayList<>();
        System.out.println("Reading CSV from: " + filePath);

        try (BufferedReader br = new BufferedReader(new FileReader(filePath))) {
            String line;
            boolean firstLine = true;

            while ((line = br.readLine()) != null) {
                System.out.println("Line: " + line);
                if (firstLine) {
                    firstLine = false;
                    continue;
                }

                String[] values = line.split(",");
                if (values.length < 6) {
                    System.out.println("Skipping malformed line: " + line);
                    continue;
                }

                String name = values[0];
                double lat = Double.parseDouble(values[1]);
                double lon = Double.parseDouble(values[2]);
                int demand = Integer.parseInt(values[3]);
                String address = values[4];
                String school = values[5];

                points.add(new PickupPoint(name, lat, lon, demand, address, school));
            }

        } catch (IOException e) {
            System.out.println("Error reading CSV: " + e.getMessage());
            e.printStackTrace();
        }

        System.out.println("Total points loaded: " + points.size());
        return points;
    }

}
//code generated from Microsoft co-pilot task#13/#14 Jack
