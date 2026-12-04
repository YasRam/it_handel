import React, { useState, useEffect, useCallback } from 'react';
import { fetchLocations, createLocation, updateLocation, deleteLocation } from '../api/locationApi';
import { fetchPlaces, createPlace, updatePlace, deletePlace } from '../api/placeApi';
import { useAuth } from '../context/AuthContext';

function LocationsManager({ onError }) {
  const { user, isAdmin, isViewer } = useAuth();
  const [locations, setLocations] = useState([]);
  const [placesByLoc, setPlacesByLoc] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expandedLocId, setExpandedLocId] = useState(null);
  const [newLocationName, setNewLocationName] = useState('');
  const [editingLocation, setEditingLocation] = useState(null);
  const [newPlaceName, setNewPlaceName] = useState({});
  const [editingPlace, setEditingPlace] = useState(null);
  const [saving, setSaving] = useState(false);

  const visibleLocations = isAdmin
    ? locations
    : locations.filter((l) => l.id === user?.location_id);

  const loadLocations = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchLocations();
      setLocations(data);
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  const loadPlaces = useCallback(async (locationId) => {
    try {
      const places = await fetchPlaces(locationId);
      setPlacesByLoc((prev) => ({ ...prev, [locationId]: places }));
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError]);

  useEffect(() => {
    loadLocations();
  }, [loadLocations]);

  useEffect(() => {
    visibleLocations.forEach((l) => loadPlaces(l.id));
  }, [locations.length, user?.location_id]);

  const handleAddLocation = async (e) => {
    e.preventDefault();
    const name = newLocationName.trim();
    if (!name || saving) return;
    try {
      setSaving(true);
      setError(null);
      await createLocation(name);
      setNewLocationName('');
      await loadLocations();
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleEditLocation = (loc) => {
    setEditingLocation(loc);
  };

  const handleUpdateLocation = async (e) => {
    e.preventDefault();
    if (!editingLocation || saving) return;
    const name = newLocationName.trim();
    if (!name) return;
    try {
      setSaving(true);
      setError(null);
      await updateLocation(editingLocation.id, name);
      setEditingLocation(null);
      setNewLocationName('');
      await loadLocations();
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLocation = async (id) => {
    if (!window.confirm('Delete this location and all its places?')) return;
    try {
      setError(null);
      await deleteLocation(id);
      await loadLocations();
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    }
  };

  const handleAddPlace = async (e, locationId) => {
    e.preventDefault();
    const name = (newPlaceName[locationId] || '').trim();
    if (!name || saving) return;
    try {
      setSaving(true);
      setError(null);
      await createPlace(locationId, name);
      setNewPlaceName((p) => ({ ...p, [locationId]: '' }));
      await loadPlaces(locationId);
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleEditPlace = (place) => {
    setEditingPlace(place);
  };

  const handleUpdatePlace = async (e) => {
    e.preventDefault();
    if (!editingPlace || saving) return;
    const name = (newPlaceName[editingPlace.id] || editingPlace.name || '').trim();
    if (!name) return;
    try {
      setSaving(true);
      setError(null);
      await updatePlace(editingPlace.id, name);
      setEditingPlace(null);
      setNewPlaceName({});
      await loadPlaces(editingPlace.location_id);
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlace = async (place) => {
    if (!window.confirm(`Delete place "${place.name}"?`)) return;
    try {
      setError(null);
      await deletePlace(place.id);
      await loadPlaces(place.location_id);
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    }
  };

  if (loading) {
    return <p className="empty-message">Loading...</p>;
  }

  return (
    <div className="locations-manager">
      <h3>Locations & Places</h3>
      <p className="locations-subtitle">
        {isAdmin ? 'Create locations and manage places within each.' : 'Manage places in your location.'}
      </p>

      {error && (
        <div className="device-types-error" role="alert">
          {error}
        </div>
      )}

      {isAdmin && (
        <div className="locations-create">
          <form onSubmit={editingLocation ? handleUpdateLocation : handleAddLocation} className="device-type-form">
            <input
              type="text"
              value={newLocationName}
              onChange={(e) => setNewLocationName(e.target.value)}
              placeholder={editingLocation ? 'New name' : 'New location name'}
            />
            <button type="submit" className="add-btn" disabled={saving}>
              {editingLocation ? 'Save' : 'Add Location'}
            </button>
            {editingLocation && (
              <button type="button" className="cancel-btn" onClick={() => { setEditingLocation(null); setNewLocationName(''); }}>
                Cancel
              </button>
            )}
          </form>
        </div>
      )}

      <div className="locations-list">
        {visibleLocations.length === 0 ? (
          <p className="empty-message">
            {isAdmin ? 'No locations yet. Add one above.' : 'You have no location assigned.'}
          </p>
        ) : (
          visibleLocations.map((loc) => (
            <div key={loc.id} className="location-block">
              <div className="location-header">
                <h4>{loc.name}</h4>
                {isAdmin && (
                  <div>
                    <button type="button" className="edit-btn" onClick={() => { handleEditLocation(loc); setNewLocationName(loc.name); }}>
                      Edit
                    </button>
                    <button type="button" className="delete-btn-small" onClick={() => handleDeleteLocation(loc.id)}>
                      ×
                    </button>
                  </div>
                )}
              </div>
              <div className="places-section">
                {!isViewer && (
                  <form onSubmit={(e) => handleAddPlace(e, loc.id)} className="place-add-form">
                    <input
                      type="text"
                      value={newPlaceName[loc.id] || ''}
                      onChange={(e) => { const { value } = e.target; setNewPlaceName((p) => ({ ...p, [loc.id]: value })); }}
                      placeholder="New place name"
                    />
                    <button type="submit" className="add-btn" disabled={saving}>Add Place</button>
                  </form>
                )}
                <ul className="places-list">
                  {(placesByLoc[loc.id] || []).map((p) => (
                    <li key={p.id} className="place-item">
                      {editingPlace?.id === p.id ? (
                        <form onSubmit={handleUpdatePlace} className="place-edit-form">
                          <input
                            type="text"
                            value={newPlaceName[p.id] ?? p.name}
                            onChange={(e) => { const { value } = e.target; setNewPlaceName((prev) => ({ ...prev, [p.id]: value })); }}
                          />
                          <button type="submit" className="edit-btn" disabled={saving}>Save</button>
                          <button type="button" className="cancel-btn" onClick={() => { setEditingPlace(null); setNewPlaceName({}); }}>
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          <span>{p.name}</span>
                          {!isViewer && (
                            <div>
                              <button type="button" className="edit-btn" onClick={() => handleEditPlace(p)}>Edit</button>
                              <button type="button" className="delete-btn-small" onClick={() => handleDeletePlace(p)}>×</button>
                            </div>
                          )}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default LocationsManager;
