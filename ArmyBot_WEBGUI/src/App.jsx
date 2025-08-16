
// Entry point for all ROS logic, UI, and state management
import React, { useEffect, useRef, useState } from 'react';
import './App.css';
import './armybot-styles.css';

// External scripts (roslib, nipplejs, etc.) will be loaded via public/index.html

const modeMap = {
  manual: 'Manual',
  follow: 'Follow Human',
  gps_waypoint: 'GPS Navigation',
  explore: 'Explore',
  return_home: 'Return Home',
};

function App() {
  // ROS connection state
  const [ros, setRos] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [rosbridgeAddress, setRosbridgeAddress] = useState('http://0.0.0.0:9090/');
  const [currentMode, setCurrentMode] = useState('manual');
  const [modeStatus, setModeStatus] = useState('');
  const [cmdLinear, setCmdLinear] = useState(0);
  const [cmdAngular, setCmdAngular] = useState(0);
  const [speed, setSpeed] = useState(1.0);
  const [runtime, setRuntime] = useState('00:00');
  const [totalDistance, setTotalDistance] = useState(0);
  const [position, setPosition] = useState({ x: 0, y: 0, z: 0 });
  const [velocity, setVelocity] = useState({ linear: 0, angular: 0 });
  const [lat, setLat] = useState(0);
  const [lon, setLon] = useState(0);
  const [alt, setAlt] = useState(0);
  const [heading, setHeading] = useState(0);
  const [gpsLat, setGpsLat] = useState('47.47894999999999');
  const [gpsLon, setGpsLon] = useState('19.057785');
  const joystickRef = useRef(null);
  const joystickInstance = useRef(null);
  const startTime = useRef(Date.now());
  const lastPosition = useRef({ x: 0, y: 0 });

  // Load external scripts (roslibjs, nipplejs, etc.)
  useEffect(() => {
    const scripts = [
      'https://cdn.jsdelivr.net/npm/roslib@1/build/roslib.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/nipplejs/0.9.0/nipplejs.min.js',
    ];
    scripts.forEach(src => {
      if (!document.querySelector(`script[src="${src}"]`)) {
        const script = document.createElement('script');
        script.src = src;
        script.async = false;
        document.body.appendChild(script);
      }
    });
  }, []);

  // Runtime timer
  useEffect(() => {
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime.current) / 1000);
      const minutes = Math.floor(elapsed / 60);
      const seconds = elapsed % 60;
      setRuntime(`${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`);
    }, 1000);
    return () => clearInterval(interval);
  }, []);


  // --- ROS Topics, Services, and Joystick Logic ---
  const cmdVelTopic = useRef(null);
  const odomTopic = useRef(null);
  const navsatTopic = useRef(null);
  const setModeService = useRef(null);

  // Connect to ROS and setup topics/services
  const connectToROS = () => {
    if (window.ROSLIB) {
      const rosInstance = new window.ROSLIB.Ros({ url: rosbridgeAddress });
      rosInstance.on('connection', () => {
        setIsConnected(true);
        setRos(rosInstance);
        setModeStatus('ROS Connected');

        // Setup topics
        cmdVelTopic.current = new window.ROSLIB.Topic({
          ros: rosInstance,
          name: '/bot_controller/cmd_vel_unstamped',
          messageType: 'geometry_msgs/Twist',
        });
        odomTopic.current = new window.ROSLIB.Topic({
          ros: rosInstance,
          name: '/bot_controller/odom',
          messageType: 'nav_msgs/Odometry',
        });
        navsatTopic.current = new window.ROSLIB.Topic({
          ros: rosInstance,
          name: '/navsat',
          messageType: 'sensor_msgs/msg/NavSatFix',
        });

        // Setup services
        setModeService.current = new window.ROSLIB.Service({
          ros: rosInstance,
          name: '/set_mode',
          serviceType: 'bot_msgs/srv/SetMode',
        });

        // Subscribe to odometry
        odomTopic.current.subscribe((message) => {
          // Position
          const pos = message.pose.pose.position;
          setPosition({ x: pos.x, y: pos.y, z: pos.z });

          // Heading from quaternion
          const o = message.pose.pose.orientation;
          const heading = Math.atan2(
            2 * (o.w * o.z + o.x * o.y),
            1 - 2 * (o.y * o.y + o.z * o.z)
          );
          setHeading(((heading * 180) / Math.PI + 360) % 360);

          // Velocity
          const vel = message.twist.twist;
          setVelocity({ linear: vel.linear.x, angular: vel.angular.z });

          // Speed
          // Update total distance
          const dx = pos.x - lastPosition.current.x;
          const dy = pos.y - lastPosition.current.y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          if (distance > 0.01) {
            setTotalDistance((prev) => prev + distance);
            lastPosition.current = { x: pos.x, y: pos.y };
          }
        });

        // Subscribe to navsat
        navsatTopic.current.subscribe((message) => {
          setLat(message.latitude);
          setLon(message.longitude);
          setAlt(message.altitude);
        });
      });
      rosInstance.on('error', (err) => {
        setIsConnected(false);
        setRos(null);
        setModeStatus('ROS Error');
      });
      rosInstance.on('close', () => {
        setIsConnected(false);
        setRos(null);
        setModeStatus('ROS Disconnected');
      });
    } else {
      setModeStatus('roslibjs not loaded');
    }
  };

  const disconnectFromROS = () => {
    if (ros) {
      ros.close();
      setRos(null);
      setIsConnected(false);
      setModeStatus('ROS Disconnected');
      if (joystickInstance.current) {
        joystickInstance.current.destroy();
        joystickInstance.current = null;
      }
      setModeService.current = null;
    }
  };

  // Joystick setup and events
  useEffect(() => {
    if (isConnected && currentMode === 'manual' && window.nipplejs && joystickRef.current) {
      if (joystickInstance.current) {
        joystickInstance.current.destroy();
      }
      joystickInstance.current = window.nipplejs.create({
        zone: joystickRef.current,
        mode: 'static',
        position: { left: '50%', top: '50%' },
        color: '#2563eb',
        size: 150,
        threshold: 0.1,
      });
      joystickInstance.current.on('move', (evt, data) => {
        if (!isConnected || !cmdVelTopic.current || currentMode !== 'manual') return;
        const maxSpeed = speed;
        const maxTurn = 1.5;
        const linear = Math.sin(data.angle.radian) * maxSpeed * data.distance / 75;
        const angular = -Math.cos(data.angle.radian) * maxTurn * data.distance / 75;
        const twist = new window.ROSLIB.Message({
          linear: { x: linear, y: 0, z: 0 },
          angular: { x: 0, y: 0, z: angular },
        });
        cmdVelTopic.current.publish(twist);
        setCmdLinear(linear);
        setCmdAngular(angular);
      });
      joystickInstance.current.on('end', () => {
        if (!isConnected || !cmdVelTopic.current) return;
        const twist = new window.ROSLIB.Message({
          linear: { x: 0, y: 0, z: 0 },
          angular: { x: 0, y: 0, z: 0 },
        });
        cmdVelTopic.current.publish(twist);
        setCmdLinear(0);
        setCmdAngular(0);
      });
    }
    return () => {
      if (joystickInstance.current) {
        joystickInstance.current.destroy();
        joystickInstance.current = null;
      }
    };
  }, [isConnected, currentMode, speed]);

  // Emergency Stop
  const emergencyStop = () => {
    if (!isConnected || !cmdVelTopic.current) return;
    const twist = new window.ROSLIB.Message({
      linear: { x: 0, y: 0, z: 0 },
      angular: { x: 0, y: 0, z: 0 },
    });
    cmdVelTopic.current.publish(twist);
    setCmdLinear(0);
    setCmdAngular(0);
  };

  // Set Mode via ROS service
  const handleModeChange = (mode) => {
    setCurrentMode(mode);
    setModeStatus(`Mode: ${modeMap[mode]}`);
    if (isConnected && setModeService.current) {
      const request = new window.ROSLIB.ServiceRequest({ mode_name: mode });
      setModeStatus(`Setting mode to ${modeMap[mode]}...`);
      setModeService.current.callService(request, (result) => {
        if (result.success) {
          setModeStatus(`Mode: ${modeMap[mode]}`);
        } else {
          setModeStatus(`Error: ${result.message}`);
        }
      }, (error) => {
        setModeStatus('Error: Service call failed');
      });
    }
  };

  // Send Return Home GPS
  const sendReturn = () => {
    if (!isConnected || !ros) return;
    const service = new window.ROSLIB.Service({
      ros: ros,
      name: '/send_gps_home',
      serviceType: 'bot_msgs/srv/GPSHome',
    });
    const request = new window.ROSLIB.ServiceRequest({
      latitude: parseFloat(gpsLat),
      longitude: parseFloat(gpsLon),
    });
    service.callService(request, (result) => {
      if (result.success) {
        setModeStatus('GPS coordinates sent. Switching to return_home mode...');
        handleModeChange('return_home');
      } else {
        setModeStatus(`Failed to set GPS: ${result.message}`);
      }
    });
  };

  return (
    <div className="container">
      {/* Header */}
      <div className="header">
        <div className="logo">UGV Control</div>
        <div className="connection-status">
          <div className={`status-dot${isConnected ? ' connected' : ''}`}></div>
          <span>{modeStatus || (isConnected ? 'ROS Connected' : 'ROS Disconnected')}</span>
        </div>
      </div>
      {/* Control Panel */}
      <div className="panel">
        <div className="panel-title">Control</div>
        <div className="connection-section">
          <div className="input-group">
            <label>ROSBridge Server</label>
            <input type="text" value={rosbridgeAddress} onChange={e => setRosbridgeAddress(e.target.value)} />
          </div>
          <div className="control-buttons">
            <div className="control-btn" onClick={connectToROS}>Connect</div>
            <div className="control-btn" onClick={disconnectFromROS}>Disconnect</div>
          </div>
        </div>
        <div className="section">
          <div className="section-title">Mode</div>
          <div className="mode-grid">
            {Object.entries(modeMap).map(([key, label]) => (
              <div
                key={key}
                className={`mode-btn${currentMode === key ? ' active' : ''}`}
                onClick={() => handleModeChange(key)}
              >
                {label}
              </div>
            ))}
          </div>
        </div>
        {/* Manual Control */}
        {currentMode === 'manual' && (
          <div className="section" id="manualControls">
            <div className="section-title">Manual Control</div>
            <div className="joystick-area" ref={joystickRef}></div>
            <div className="velocity-display">
              <div className="velocity-item">
                <span>Linear:</span>
                <span>{cmdLinear.toFixed(2)} m/s</span>
              </div>
              <div className="velocity-item">
                <span>Angular:</span>
                <span>{cmdAngular.toFixed(2)} rad/s</span>
              </div>
            </div>
            <div className="control-buttons">
              <div className="control-btn emergency">Emergency Stop</div>
            </div>
          </div>
        )}
        {/* GPS Controls */}
        {currentMode === 'gps_waypoint' && (
          <div className="section" id="gpsControls">
            <div className="section-title">GPS Target</div>
            <div className="input-group">
              <label>Latitude</label>
              <input type="number" step="0.000001" />
            </div>
            <div className="input-group">
              <label>Longitude</label>
              <input type="number" step="0.000001" />
            </div>
            <div className="control-buttons">
              <div className="control-btn">Set Target</div>
              <div className="control-btn">Navigate</div>
            </div>
          </div>
        )}
        {/* Return Home */}
        {currentMode === 'return_home' && (
          <div className="section" id="returnHome">
            <div className="section-title">Return Home</div>
            <div className="input-group">
              <label>Latitude</label>
              <input value={gpsLat} onChange={e => setGpsLat(e.target.value)} />
            </div>
            <div className="input-group">
              <label>Longitude</label>
              <input value={gpsLon} onChange={e => setGpsLon(e.target.value)} />
            </div>
            <div className="control-buttons">
              <button className="control-btn">Navigate</button>
            </div>
          </div>
        )}
        {/* Settings */}
        <div className="section">
          <div className="section-title">Settings</div>
          <div className="input-group">
            <label>Max Speed</label>
            <input type="range" min="0.1" max="2.0" step="0.1" value={speed} onChange={e => setSpeed(Number(e.target.value))} />
            <small>{speed} m/s</small>
          </div>
          <div className="input-group">
            <label>Navigation Mode</label>
            <select>
              <option>SLAM Mapping</option>
              <option>Map-based</option>
              <option>Mapless</option>
            </select>
          </div>
        </div>
      </div>
      {/* Visualization Panel */}
      <div className="panel">
        <div className="panel-title">Camera Feed</div>
        <div className="camera-container">
          <img src="http://0.0.0.0:8080/stream?topic=/camera/image_raw" className="image-view" alt="Camera Feed" />
        </div>
        <div className="map-container">
          <div className="map-placeholder">
            <div id="map-canvas" style={{ width: 800, height: 600, border: '1px solid #444' }}></div>
          </div>
        </div>
      </div>
      {/* Status Panel */}
      <div className="panel">
        <div className="panel-title">Status</div>
        <div className="section">
          <div className="section-title">Robot</div>
          <div className="status-item">
            <span className="status-label">Mode</span>
            <span className="status-value">{modeMap[currentMode]}</span>
          </div>
          <div className="status-item">
            <span className="status-label">Speed</span>
            <span className="status-value">{velocity.linear.toFixed(2)} m/s</span>
          </div>
          <div className="status-item">
            <span className="status-label">Battery</span>
            <span className="status-value">85%</span>
          </div>
          <div className="battery-bar">
            <div className="battery-fill"></div>
          </div>
        </div>
        <div className="section">
          <div className="section-title">Position</div>
          <div className="status-item">
            <span className="status-label">X</span>
            <span className="status-value">{position.x.toFixed(2)} m</span>
          </div>
          <div className="status-item">
            <span className="status-label">Y</span>
            <span className="status-value">{position.y.toFixed(2)} m</span>
          </div>
          <div className="status-item">
            <span className="status-label">Z</span>
            <span className="status-value">{position.z.toFixed(2)} m</span>
          </div>
          <div className="status-item">
            <span className="status-label">Latitude</span>
            <span className="status-value">{lat.toFixed(2)}</span>
          </div>
          <div className="status-item">
            <span className="status-label">Longitude</span>
            <span className="status-value">{lon.toFixed(2)}</span>
          </div>
          <div className="status-item">
            <span className="status-label">Altitude</span>
            <span className="status-value">{alt.toFixed(2)}</span>
          </div>
          <div className="status-item">
            <span className="status-label">Heading</span>
            <span className="status-value">{heading}°</span>
          </div>
        </div>
        <div className="section">
          <div className="section-title">Velocity</div>
          <div className="status-item">
            <span className="status-label">Linear X</span>
            <span className="status-value">{velocity.linear.toFixed(2)} m/s</span>
          </div>
          <div className="status-item">
            <span className="status-label">Angular Z</span>
            <span className="status-value">{velocity.angular.toFixed(2)} rad/s</span>
          </div>
        </div>
        <div className="section">
          <div className="section-title">Sensors</div>
          <div className="status-item">
            <span className="status-label">3D LiDAR</span>
            <span className="status-value success">Active</span>
          </div>
          <div className="status-item">
            <span className="status-label">Camera</span>
            <span className="status-value success">Active</span>
          </div>
          <div className="status-item">
            <span className="status-label">IMU</span>
            <span className="status-value success">Active</span>
          </div>
          <div className="status-item">
            <span className="status-label">AprilTag</span>
            <span className="status-value warning">No Target</span>
          </div>
        </div>
        <div className="section">
          <div className="section-title">Mission</div>
          <div className="status-item">
            <span className="status-label">Task</span>
            <span className="status-value">Standby</span>
          </div>
          <div className="status-item">
            <span className="status-label">Runtime</span>
            <span className="status-value">{runtime}</span>
          </div>
          <div className="status-item">
            <span className="status-label">Distance</span>
            <span className="status-value">{totalDistance.toFixed(2)} m</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
