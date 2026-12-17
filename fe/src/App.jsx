import { useEffect } from 'react';
import { Provider } from 'react-redux';
import { store } from '@/store';
import AppRouter from '@/router';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import Toasts from '@/components/ui/Toasts';
import { getCurrentUser, setInitialized } from '@/store/slices/authSlice';
import { getToken } from '@/utils/authStorage';

function App() {
  useEffect(() => {
    // Get current user on app start if token exists
    const token = getToken();
    if (token) {
      store.dispatch(getCurrentUser());
    } else {
      // No token, mark as initialized
      store.dispatch(setInitialized());
    }
  }, []);

  return (
    <Provider store={store}>
      <AppRouter />
      <Toasts />
      <ConfirmDialog />
    </Provider>
  );
}

export default App;
