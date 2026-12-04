import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;

class AndroidApiSmoke {
    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Usage: java scripts/AndroidApiSmoke.java https://your-site.netlify.app");
        String base = args[0].replaceAll("/+$", "");
        check(base + "/api/v1/stations?q=Civic%20Square", 200, "\"id\":\"civic-square\"");
        check(base + "/api/v1/stations/civic-square", 200, "\"alerts\":[");
        check(base + "/api/v1/alerts?line=M2", 200, "\"data\":[]");
        check(base + "/api/v1/alerts?line=M3", 200, "\"state\":\"Planned work\"");
        check(base + "/api/v1/stations/unknown", 404, "\"error\"");
        check(base + "/api/v2/stations?q=Obor", 200, "\"name\":\"Obor\"");
        check(base + "/api/v2/stations/obor", 200, "\"source\":\"openstreetmap\"");
        System.out.println("Seven originless HttpURLConnection API checks passed.");
    }

    private static void check(String url, int status, String expected) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create(url).toURL().openConnection();
        connection.setRequestProperty("Accept", "application/json");
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(5000);
        connection.setInstanceFollowRedirects(false);
        try {
            int actual = connection.getResponseCode();
            if (actual != status) throw new AssertionError(url + " returned " + actual);
            if (!connection.getContentType().startsWith("application/json")) {
                throw new AssertionError(url + " did not return JSON");
            }
            try (InputStream input = actual >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                String body = new String(input.readAllBytes(), StandardCharsets.UTF_8);
                if (!body.contains(expected)) throw new AssertionError(url + " returned unexpected data");
            }
        } finally {
            connection.disconnect();
        }
    }
}
