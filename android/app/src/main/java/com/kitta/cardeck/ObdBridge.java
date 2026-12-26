package com.kitta.cardeck;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Bluetooth transport for ELM327 OBD-II adapters.
 *
 * This class only moves raw text between JavaScript and the adapter. All ELM327
 * initialization, PID parsing, validation and reconnect logic lives in
 * client/src/lib/obd.ts so it can be tested with mocked transports.
 */
public class ObdBridge {
    public interface Sink {
        void emit(String event, String value);
    }

    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final UUID NUS_SERVICE = UUID.fromString("6e400001-b5a3-f393-e0a9-e50e24dcca9e");
    private static final UUID NUS_TX = UUID.fromString("6e400002-b5a3-f393-e0a9-e50e24dcca9e");
    private static final UUID NUS_RX = UUID.fromString("6e400003-b5a3-f393-e0a9-e50e24dcca9e");
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private static final int CONNECT_TIMEOUT_MS = 12000;
    private static final int SCAN_DURATION_MS = 10000;
    private static final int CLASSIC_COMMAND_TIMEOUT_MS = 2500;
    private static final int BLE_COMMAND_TIMEOUT_MS = 3000;

    private final Context context;
    private final Sink sink;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Object stateLock = new Object();
    private final AtomicInteger connectSeq = new AtomicInteger(0);

    // Connection state shared with JavaScript.
    private volatile String state = "idle";
    private volatile String activeAddress = null;
    private volatile String activeTransport = null;
    private volatile String activeName = null;

    // Classic Bluetooth.
    private volatile BluetoothSocket classicSocket;

    // BLE.
    private volatile BluetoothGatt gatt;
    private volatile BluetoothGattCharacteristic writeCharacteristic;
    private volatile BluetoothGattCharacteristic notifyCharacteristic;
    private volatile boolean bleReady = false;
    private final Object bleLock = new Object();
    private final StringBuilder bleBuffer = new StringBuilder();

    // BLE scan.
    private BluetoothLeScanner bleScanner;
    private ScanCallback scanCallback;
    private final Map<String, JSONObject> scanDevices = new LinkedHashMap<>();
    private boolean scanning = false;

    public ObdBridge(Context context, Sink sink) {
        this.context = context.getApplicationContext();
        this.sink = sink;
    }

    private boolean hasPermission(String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasConnectPermission() {
        if (Build.VERSION.SDK_INT >= 31) {
            return hasPermission(Manifest.permission.BLUETOOTH_CONNECT);
        }
        return true;
    }

    private boolean hasScanPermission() {
        if (Build.VERSION.SDK_INT >= 31) {
            return hasPermission(Manifest.permission.BLUETOOTH_SCAN);
        }
        return hasPermission(Manifest.permission.ACCESS_FINE_LOCATION);
    }

    private BluetoothAdapter adapter() {
        android.bluetooth.BluetoothManager manager =
            (android.bluetooth.BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    private void emit(String event, JSONObject payload) {
        try {
            sink.emit(event, payload.toString());
        } catch (Exception ignored) { }
    }

    private void emitConnection(String newState, String message) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("state", newState);
            payload.put("transport", activeTransport == null ? JSONObject.NULL : activeTransport);
            payload.put("address", activeAddress == null ? JSONObject.NULL : activeAddress);
            payload.put("name", activeName == null ? JSONObject.NULL : activeName);
            payload.put("message", message == null ? "" : message);
            payload.put("timestamp", System.currentTimeMillis());
            emit("obdConnection", payload);
        } catch (Exception ignored) { }
    }

    private void setState(String newState, String message) {
        state = newState;
        emitConnection(newState, message);
    }

    /** Returns bonded adapters (Classic and BLE) as a JSON array string. */
    public String getBondedDevices() {
        JSONArray result = new JSONArray();
        try {
            if (!hasConnectPermission()) {
                return result.toString();
            }
            BluetoothAdapter bt = adapter();
            if (bt == null) return result.toString();
            Set<BluetoothDevice> bonded = bt.getBondedDevices();
            if (bonded != null) {
                for (BluetoothDevice device : bonded) {
                    JSONObject item = new JSONObject();
                    String name = device.getName();
                    item.put("name", name == null || name.isEmpty() ? device.getAddress() : name);
                    item.put("address", device.getAddress());
                    item.put("transport", device.getType() == BluetoothDevice.DEVICE_TYPE_LE ? "ble" : "classic");
                    item.put("paired", true);
                    result.put(item);
                }
            }
        } catch (Exception ignored) { }
        return result.toString();
    }

    /** Starts a 10 second BLE scan. Each named result is sent as an obdDevice event. */
    public void startScan() {
        mainHandler.post(() -> startScanInternal());
    }

    private void startScanInternal() {
        try {
            BluetoothAdapter bt = adapter();
            if (bt == null || !bt.isEnabled()) {
                emitScan("error", "Bluetooth is off. Turn on Bluetooth to find adapters.");
                return;
            }
            if (!hasScanPermission()) {
                emitScan("error", "Bluetooth scan permission is missing. Allow Nearby devices and Location for KittaCarDeck.");
                return;
            }
            if (Build.VERSION.SDK_INT >= 31 && !hasPermission(Manifest.permission.BLUETOOTH_CONNECT)) {
                emitScan("error", "Bluetooth permission is missing. Allow Nearby devices for KittaCarDeck.");
                return;
            }
            if (scanning) return;
            bleScanner = bt.getBluetoothLeScanner();
            if (bleScanner == null) {
                emitScan("error", "BLE scanning is not available on this device.");
                return;
            }
            scanDevices.clear();
            scanCallback = new ScanCallback() {
                @Override public void onScanResult(int callbackType, ScanResult result) {
                    handleScanResult(result);
                }
                @Override public void onBatchScanResults(java.util.List<ScanResult> results) {
                    if (results != null) for (ScanResult result : results) handleScanResult(result);
                }
                @Override public void onScanFailed(int errorCode) {
                    scanning = false;
                    emitScan("error", "BLE scan failed (code " + errorCode + ").");
                }
            };
            scanning = true;
            bleScanner.startScan(scanCallback);
            emitScan("started", "Scanning for BLE adapters…");
            mainHandler.postDelayed(() -> {
                if (scanning) stopScanInternal("Scan complete.");
            }, SCAN_DURATION_MS);
        } catch (SecurityException e) {
            scanning = false;
            emitScan("error", "Bluetooth scan permission is missing.");
        } catch (Exception e) {
            scanning = false;
            emitScan("error", "BLE scan could not start: " + e.getMessage());
        }
    }

    private void handleScanResult(ScanResult result) {
        try {
            if (result == null || result.getDevice() == null) return;
            BluetoothDevice device = result.getDevice();
            String name = null;
            if (result.getScanRecord() != null) name = result.getScanRecord().getDeviceName();
            if (name == null || name.isEmpty()) {
                if (hasConnectPermission()) name = device.getName();
            }
            if (name == null || name.trim().isEmpty()) return;
            String address = device.getAddress();
            if (address == null || address.isEmpty() || scanDevices.containsKey(address)) return;
            JSONObject item = new JSONObject();
            item.put("name", name.trim());
            item.put("address", address);
            item.put("transport", "ble");
            item.put("paired", false);
            scanDevices.put(address, item);
            emit("obdDevice", item);
        } catch (Exception ignored) { }
    }

    public void stopScan() {
        mainHandler.post(() -> stopScanInternal("Scan stopped."));
    }

    private void stopScanInternal(String message) {
        if (!scanning) return;
        scanning = false;
        try {
            if (bleScanner != null && scanCallback != null) bleScanner.stopScan(scanCallback);
        } catch (Exception ignored) { }
        scanCallback = null;
        emitScan("stopped", message);
    }

    private void emitScan(String scanState, String message) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("state", scanState);
            payload.put("message", message == null ? "" : message);
            emit("obdScan", payload);
        } catch (Exception ignored) { }
    }

    /** Connects to the selected adapter. Never chooses a device on its own. */
    public void connect(String address, String transport) {
        if (address == null || address.trim().isEmpty()) return;
        String kind = "ble".equalsIgnoreCase(transport) ? "ble" : "classic";
        int attempt;
        synchronized (stateLock) {
            if ("connecting".equals(state)) {
                emitConnection("error", "A connection is already in progress.");
                return;
            }
            if ("connected".equals(state) && address.equals(activeAddress) && kind.equals(activeTransport)) {
                emitConnection("connected", "Already connected.");
                return;
            }
            if ("connected".equals(state) || "connecting".equals(state) || gatt != null || classicSocket != null) {
                closeActive();
            }
            attempt = connectSeq.incrementAndGet();
            activeAddress = address.trim();
            activeTransport = kind;
            state = "connecting";
        }
        mainHandler.post(() -> stopScanInternal("Scan stopped."));
        emitConnection("connecting", "Connecting…");
        final String targetAddress = activeAddress;
        ioExecutor.execute(() -> {
            if ("classic".equals(kind)) {
                connectClassic(attempt, targetAddress);
            } else {
                connectBle(attempt, targetAddress);
            }
        });
    }

    private String lookupName(String address) {
        try {
            BluetoothAdapter bt = adapter();
            if (bt != null && hasConnectPermission()) {
                BluetoothDevice device = bt.getRemoteDevice(address);
                String name = device.getName();
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (Exception ignored) { }
        return address;
    }

    private void connectClassic(int attempt, String address) {
        BluetoothSocket socket = null;
        try {
            if (!hasConnectPermission()) {
                failConnect(attempt, "Bluetooth permission is missing. Allow Nearby devices for KittaCarDeck.");
                return;
            }
            BluetoothAdapter bt = adapter();
            if (bt == null || !bt.isEnabled()) {
                failConnect(attempt, "Bluetooth is off. Turn on Bluetooth first.");
                return;
            }
            activeName = lookupName(address);
            BluetoothDevice device = bt.getRemoteDevice(address);
            bt.cancelDiscovery();
            try {
                socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
            } catch (Exception e) {
                failConnect(attempt, "This adapter has no Classic Bluetooth serial service.");
                return;
            }
            final BluetoothSocket pending = socket;
            final String[] error = new String[1];
            Thread worker = new Thread(() -> {
                try {
                    pending.connect();
                } catch (Exception e) {
                    error[0] = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                }
            }, "KittaObdClassicConnect");
            worker.start();
            worker.join(CONNECT_TIMEOUT_MS);
            if (worker.isAlive()) {
                try { pending.close(); } catch (Exception ignored) { }
                failConnect(attempt, "Connection timed out after " + (CONNECT_TIMEOUT_MS / 1000) + " s.");
                return;
            }
            if (error[0] != null) {
                try { pending.close(); } catch (Exception ignored) { }
                failConnect(attempt, "Classic Bluetooth connection failed: " + error[0]);
                return;
            }
            synchronized (stateLock) {
                if (attempt != connectSeq.get() || !"connecting".equals(state)) {
                    try { pending.close(); } catch (Exception ignored) { }
                    return;
                }
                classicSocket = pending;
                state = "connected";
            }
            emitConnection("connected", "Adapter connected over Classic Bluetooth.");
        } catch (Exception e) {
            if (socket != null) { try { socket.close(); } catch (Exception ignored) { } }
            failConnect(attempt, "Classic Bluetooth connection failed: " + e.getMessage());
        }
    }

    private void failConnect(int attempt, String message) {
        synchronized (stateLock) {
            if (attempt != connectSeq.get()) return;
            classicSocket = null;
            gatt = null;
            bleReady = false;
            state = "error";
        }
        emitConnection("error", message);
    }

    private void connectBle(int attempt, String address) {
        try {
            if (!hasConnectPermission()) {
                failConnect(attempt, "Bluetooth permission is missing. Allow Nearby devices for KittaCarDeck.");
                return;
            }
            BluetoothAdapter bt = adapter();
            if (bt == null || !bt.isEnabled()) {
                failConnect(attempt, "Bluetooth is off. Turn on Bluetooth first.");
                return;
            }
            activeName = lookupName(address);
            BluetoothDevice device = bt.getRemoteDevice(address);
            mainHandler.post(() -> {
                synchronized (stateLock) {
                    if (attempt != connectSeq.get() || !"connecting".equals(state)) return;
                }
                try {
                    bleReady = false;
                    synchronized (bleLock) { bleBuffer.setLength(0); }
                    gatt = device.connectGatt(context, false, bleCallback, BluetoothDevice.TRANSPORT_LE);
                    if (gatt == null) {
                        failConnect(attempt, "BLE connection could not start.");
                        return;
                    }
                    mainHandler.postDelayed(() -> {
                        if (attempt == connectSeq.get() && "connecting".equals(state) && !bleReady) {
                            closeBleInternal();
                            failConnect(attempt, "BLE connection timed out after " + (CONNECT_TIMEOUT_MS / 1000) + " s.");
                        }
                    }, CONNECT_TIMEOUT_MS);
                } catch (SecurityException e) {
                    failConnect(attempt, "Bluetooth permission is missing for BLE.");
                } catch (Exception e) {
                    failConnect(attempt, "BLE connection failed: " + e.getMessage());
                }
            });
        } catch (Exception e) {
            failConnect(attempt, "BLE connection failed: " + e.getMessage());
        }
    }

    private final BluetoothGattCallback bleCallback = new BluetoothGattCallback() {
        @Override public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (g == null || g != gatt) return;
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                try { g.discoverServices(); }
                catch (Exception e) { dropBle("BLE service discovery failed."); }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                boolean wasReady = bleReady;
                bleReady = false;
                synchronized (bleLock) { bleLock.notifyAll(); }
                closeBleInternal();
                if (wasReady && "connected".equals(state)) {
                    state = "disconnected";
                    emitConnection("disconnected", "Adapter disconnected.");
                } else if ("connecting".equals(state)) {
                    failConnect(connectSeq.get(), "BLE connection failed (status " + status + ").");
                }
            }
        }

        @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (g == null || g != gatt) return;
            if (status != BluetoothGatt.GATT_SUCCESS) {
                dropBle("BLE service discovery failed (status " + status + ").");
                return;
            }
            BluetoothGattCharacteristic tx = null, rx = null;
            BluetoothGattService nus = g.getService(NUS_SERVICE);
            if (nus != null) {
                tx = nus.getCharacteristic(NUS_TX);
                rx = nus.getCharacteristic(NUS_RX);
            }
            if (tx == null || rx == null) {
                for (BluetoothGattService service : g.getServices()) {
                    for (BluetoothGattCharacteristic c : service.getCharacteristics()) {
                        int props = c.getProperties();
                        if (rx == null && (props & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0) rx = c;
                        if (tx == null && (props & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0) tx = c;
                    }
                }
            }
            if (tx == null || rx == null) {
                dropBle("BLE adapter has no writable and notify characteristic.");
                return;
            }
            writeCharacteristic = tx;
            notifyCharacteristic = rx;
            try {
                g.setCharacteristicNotification(rx, true);
                BluetoothGattDescriptor descriptor = rx.getDescriptor(CCCD);
                if (descriptor != null) {
                    descriptor.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                    g.writeDescriptor(descriptor);
                }
            } catch (Exception e) {
                dropBle("BLE notifications could not be enabled: " + e.getMessage());
                return;
            }
            synchronized (bleLock) { bleBuffer.setLength(0); }
            bleReady = true;
            synchronized (stateLock) {
                if (!"connecting".equals(state)) return;
                state = "connected";
            }
            emitConnection("connected", "Adapter connected over BLE.");
        }

        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            appendBle(c == null ? null : c.getValue());
        }

        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
            appendBle(value);
        }
    };

    private void appendBle(byte[] bytes) {
        if (bytes == null || bytes.length == 0) return;
        synchronized (bleLock) {
            bleBuffer.append(new String(bytes, StandardCharsets.UTF_8));
            int prompt = bleBuffer.indexOf(">");
            if (prompt >= 0 || bleBuffer.length() > 4096) bleLock.notifyAll();
        }
    }

    private void dropBle(String message) {
        bleReady = false;
        synchronized (bleLock) { bleLock.notifyAll(); }
        closeBleInternal();
        if ("connected".equals(state) || "connecting".equals(state)) {
            state = "disconnected";
            emitConnection("disconnected", message);
        }
    }

    private void closeBleInternal() {
        BluetoothGatt old = gatt;
        gatt = null;
        writeCharacteristic = null;
        notifyCharacteristic = null;
        bleReady = false;
        synchronized (bleLock) { bleLock.notifyAll(); }
        if (old != null) {
            try { old.disconnect(); } catch (Exception ignored) { }
            try { old.close(); } catch (Exception ignored) { }
        }
    }

    private void closeClassicInternal() {
        BluetoothSocket old = classicSocket;
        classicSocket = null;
        if (old != null) {
            try { old.close(); } catch (Exception ignored) { }
        }
    }

    private void closeActive() {
        connectSeq.incrementAndGet();
        closeClassicInternal();
        closeBleInternal();
    }

    public void disconnect() {
        stopScanInternal("Scan stopped.");
        synchronized (stateLock) {
            connectSeq.incrementAndGet();
            closeClassicInternal();
            closeBleInternal();
            state = "idle";
        }
        emitConnection("disconnected", "Disconnected.");
    }

    /** Sends one ELM327 command. The response arrives as an obdResponse event. */
    public void send(String command, String requestId) {
        if (command == null || command.trim().isEmpty()) {
            emitResponse(requestId, false, null, "Empty command");
            return;
        }
        final String trimmed = command.trim();
        final boolean isReset = trimmed.toUpperCase().startsWith("ATZ") || trimmed.toUpperCase().equals("ATWS");
        ioExecutor.execute(() -> {
            if (!"connected".equals(state)) {
                emitResponse(requestId, false, null, "Adapter is not connected");
                return;
            }
            if ("classic".equals(activeTransport)) {
                sendClassic(trimmed, requestId, isReset ? 4000 : CLASSIC_COMMAND_TIMEOUT_MS);
            } else {
                sendBle(trimmed, requestId, isReset ? 4500 : BLE_COMMAND_TIMEOUT_MS);
            }
        });
    }

    private void sendClassic(String command, String requestId, long timeoutMs) {
        BluetoothSocket socket = classicSocket;
        if (socket == null || !socket.isConnected()) {
            handleClassicLost("Adapter socket is closed.");
            emitResponse(requestId, false, null, "Adapter is not connected");
            return;
        }
        try {
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();
            while (in.available() > 0) in.read();
            out.write((command + "\r").getBytes(StandardCharsets.UTF_8));
            out.flush();
            StringBuilder response = new StringBuilder();
            long end = SystemClock.elapsedRealtime() + timeoutMs;
            boolean gotPrompt = false;
            while (SystemClock.elapsedRealtime() < end) {
                if (in.available() > 0) {
                    int c = in.read();
                    if (c < 0) throw new IOException("Socket closed");
                    if (c == '>') { gotPrompt = true; break; }
                    if (c != 0) response.append((char) c);
                } else {
                    try { Thread.sleep(10); } catch (InterruptedException e) { break; }
                }
            }
            String text = response.toString().trim();
            if (text.isEmpty() && !gotPrompt) {
                emitResponse(requestId, false, null, "Adapter response timed out");
                return;
            }
            emitResponse(requestId, true, text, null);
        } catch (IOException e) {
            handleClassicLost("Adapter disconnected: " + (e.getMessage() == null ? "I/O error" : e.getMessage()));
            emitResponse(requestId, false, null, "Adapter disconnected");
        } catch (Exception e) {
            emitResponse(requestId, false, null, "Classic Bluetooth error: " + e.getMessage());
        }
    }

    private void handleClassicLost(String message) {
        boolean wasConnected = "connected".equals(state);
        closeClassicInternal();
        if (wasConnected) {
            state = "disconnected";
            emitConnection("disconnected", message);
        }
    }

    private void sendBle(String command, String requestId, long timeoutMs) {
        BluetoothGatt g = gatt;
        BluetoothGattCharacteristic c = writeCharacteristic;
        if (g == null || c == null || !bleReady) {
            emitResponse(requestId, false, null, "BLE adapter is not connected");
            return;
        }
        try {
            synchronized (bleLock) { bleBuffer.setLength(0); }
            int props = c.getProperties();
            c.setWriteType((props & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
                ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
            c.setValue((command + "\r").getBytes(StandardCharsets.UTF_8));
            if (!g.writeCharacteristic(c)) {
                emitResponse(requestId, false, null, "BLE write rejected");
                return;
            }
            long end = SystemClock.elapsedRealtime() + timeoutMs;
            String text = null;
            synchronized (bleLock) {
                while (true) {
                    int prompt = bleBuffer.indexOf(">");
                    if (prompt >= 0) {
                        text = bleBuffer.substring(0, prompt).trim();
                        break;
                    }
                    if (!bleReady && gatt == null) break;
                    long left = end - SystemClock.elapsedRealtime();
                    if (left <= 0) {
                        String partial = bleBuffer.toString().trim();
                        if (!partial.isEmpty()) text = partial;
                        break;
                    }
                    try { bleLock.wait(Math.min(100, left)); } catch (InterruptedException e) { break; }
                }
            }
            if (text == null) {
                emitResponse(requestId, false, null, "BLE response timed out");
                return;
            }
            emitResponse(requestId, true, text, null);
        } catch (SecurityException e) {
            emitResponse(requestId, false, null, "Bluetooth permission is missing.");
        } catch (Exception e) {
            emitResponse(requestId, false, null, "BLE communication error: " + e.getMessage());
        }
    }

    private void emitResponse(String requestId, boolean ok, String data, String error) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("id", requestId == null ? "" : requestId);
            payload.put("ok", ok);
            payload.put("data", data == null ? JSONObject.NULL : data);
            payload.put("error", error == null ? JSONObject.NULL : error);
            payload.put("timestamp", System.currentTimeMillis());
            emit("obdResponse", payload);
        } catch (Exception ignored) { }
    }

    /** Stops all work and releases Bluetooth resources. */
    public void shutdown() {
        mainHandler.post(() -> stopScanInternal("Scan stopped."));
        synchronized (stateLock) {
            connectSeq.incrementAndGet();
            closeClassicInternal();
            closeBleInternal();
            state = "idle";
        }
        ioExecutor.shutdownNow();
    }
}
