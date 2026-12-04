import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { fetchDevices, createDevice, updateDevice, updateDeviceStatus, deleteDevice, moveDevicePlace } from '../api/deviceApi';
import { fetchDeviceTypes } from '../api/deviceTypeApi';
import { fetchLocations } from '../api/locationApi';
import { fetchPlaces, fetchAllPlaces } from '../api/placeApi';
import DeviceForm from './DeviceForm';
import DeviceList from './DeviceList';
import DeviceFilter from './DeviceFilter';
import DeviceExcelActions from './DeviceExcelActions';
import DecommissioningForm from './DecommissioningForm';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';

function DeviceManager({ onError, isAdmin, readOnly = false }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const [devices, setDevices] = useState([]);
  const [deviceTypes, setDeviceTypes] = useState([]);
  const [locations, setLocations] = useState([]);
  const [places, setPlaces] = useState([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [placeFilter, setPlaceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [editingDevice, setEditingDevice] = useState(null);
  const [decommissioningDevice, setDecommissioningDevice] = useState(null);
  const [showForm, setShowForm] = useState(false);

  const locationOptions = locations;
  const placeOptions = places;

  const filteredDevices = useMemo(() => {
    return devices.filter((d) => {
      if (typeFilter && d.type !== typeFilter) return false;
      if (statusFilter && d.status !== statusFilter) return false;
      return true;
    });
  }, [devices, typeFilter, statusFilter]);

  const loadDevices = useCallback(async () => {
    try {
      const opts = {};
      if (isAdmin && locationFilter) opts.location_id = locationFilter;
      if (!isAdmin && placeFilter) opts.place_id = placeFilter;
      const data = await fetchDevices(opts);
      setDevices(data);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setLoading(false);
    }
  }, [onError, isAdmin, locationFilter, placeFilter]);

  const loadDeviceTypes = useCallback(async () => {
    try {
      const types = await fetchDeviceTypes();
      setDeviceTypes(types);
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError]);

  const loadLocations = useCallback(async () => {
    try {
      const locs = await fetchLocations();
      setLocations(locs);
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError]);

  const loadPlaces = useCallback(async () => {
    try {
      if (isAdmin) {
        const all = await fetchAllPlaces();
        setPlaces(all);
      } else if (user?.location_id) {
        const p = await fetchPlaces(user.location_id);
        setPlaces(p);
      } else if (user?.role === 'provider') {
        const p = await fetchPlaces();
        setPlaces(p || []);
      } else {
        setPlaces([]);
      }
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError, isAdmin, user?.location_id, user?.role]);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    loadDeviceTypes();
  }, [loadDeviceTypes]);

  useEffect(() => {
    loadLocations();
  }, [loadLocations]);

  useEffect(() => {
    loadPlaces();
  }, [loadPlaces]);

  const handleCreate = async (device) => {
    try {
      const created = await createDevice(device);
      setDevices((prev) => [...prev, created]);
      setShowForm(false);
    } catch (err) {
      onError?.(err.message);
    }
  };

  const handleUpdate = async (device) => {
    try {
      const updated = await updateDevice(editingDevice.id, device);
      setDevices((prev) =>
        prev.map((d) => (d.id === editingDevice.id ? updated : d))
      );
      setEditingDevice(null);
    } catch (err) {
      onError?.(err.message);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm(t('devices.confirmDelete'))) return;
    try {
      await deleteDevice(id);
      setDevices((prev) => prev.filter((d) => d.id !== id));
      if (editingDevice?.id === id) setEditingDevice(null);
      if (decommissioningDevice?.id === id) setDecommissioningDevice(null);
    } catch (err) {
      onError?.(err.message);
    }
  };

  const handleDecommissionSuccess = (result) => {
    if (result?.original_device_id) {
      setDevices((prev) => prev.filter((d) => d.id !== result.original_device_id));
    }
    setDecommissioningDevice(null);
  };

  const handleMovePlace = async (device, placeId) => {
    try {
      const updated = await moveDevicePlace(device.id, placeId);
      setDevices((prev) => prev.map((d) => (d.id === device.id ? updated : d)));
      onError?.(null);
    } catch (err) {
      onError?.(err.message);
    }
  };

  const handleStatusChange = async (device, status) => {
    try {
      const updated = await updateDeviceStatus(device.id, status);
      setDevices((prev) => prev.map((d) => (d.id === device.id ? updated : d)));
      onError?.(null);
    } catch (err) {
      onError?.(err.message);
    }
  };

  if (loading) {
    return <p className="empty-message">{t('devices.loading')}</p>;
  }

  return (
    <div className="device-manager">
      <div className="device-header">
        <h2>{t('nav.devices')}</h2>
        <DeviceFilter
          typeFilter={typeFilter}
          locationFilter={locationFilter}
          placeFilter={placeFilter}
          statusFilter={statusFilter}
          deviceTypes={deviceTypes}
          locations={locationOptions}
          places={placeOptions}
          onTypeChange={setTypeFilter}
          onLocationChange={setLocationFilter}
          onPlaceChange={setPlaceFilter}
          onStatusChange={setStatusFilter}
          isAdmin={isAdmin}
        />
        <DeviceExcelActions
          devices={filteredDevices}
          onImport={loadDevices}
          onError={onError}
          canImport={!readOnly}
        />
        {!readOnly && !showForm && !editingDevice && (
          <button
            type="button"
            className="add-btn"
            onClick={() => setShowForm(true)}
          >
            + {t('device.add')}
          </button>
        )}
      </div>

      {decommissioningDevice && (
        <div className="device-form-container">
          <DecommissioningForm
            device={decommissioningDevice}
            onSuccess={handleDecommissionSuccess}
            onCancel={() => setDecommissioningDevice(null)}
            onError={onError}
            isAdmin={isAdmin}
          />
        </div>
      )}

      {(showForm || editingDevice) && !decommissioningDevice && (
        <div className="device-form-container">
          <DeviceForm
            device={editingDevice}
            deviceTypes={deviceTypes}
            locations={locations}
            places={places}
            onSubmit={editingDevice ? handleUpdate : handleCreate}
            onCancel={
              editingDevice
                ? () => setEditingDevice(null)
                : () => setShowForm(false)
            }
            submitLabel={editingDevice ? t('common.save') : t('device.add')}
            placeRequired={!isAdmin}
          />
        </div>
      )}

      <DeviceList
        devices={filteredDevices}
        isEmptyFilter={devices.length > 0 && filteredDevices.length === 0}
        onStatusChange={readOnly ? undefined : handleStatusChange}
        onEdit={readOnly ? undefined : (d) => {
          setShowForm(false);
          setDecommissioningDevice(null);
          setEditingDevice(d);
        }}
        onDecommission={readOnly ? undefined : (d) => {
          setShowForm(false);
          setEditingDevice(null);
          setDecommissioningDevice(d);
        }}
        onMovePlace={readOnly ? undefined : handleMovePlace}
        onDelete={handleDelete}
        canDelete={isAdmin}
        decommissionLabel={isAdmin ? t('devices.decommission') : t('devices.requestDecommission')}
        places={places}
        locations={locations}
      />
    </div>
  );
}

export default DeviceManager;
